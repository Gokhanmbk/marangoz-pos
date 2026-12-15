import type { ApiHatasi, YayinOlayi } from '@marangoz/shared';

const TOKEN_ANAHTARI = 'marangoz.token';
const CIHAZ_ANAHTARI = 'marangoz.cihaz';

/**
 * Rastgele UUID (v4). Tabletler sunucuyu iç ağda düz http ile açtığı için tarayıcı
 * `crypto.randomUUID`'yi vermez (yalnızca https/localhost'ta var); `getRandomValues` her yerde çalışır.
 */
export function yeniKimlik(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Her tarayıcı/tablet kalıcı bir cihaz kimliği taşır; işlemler hangi cihazdan yapıldığıyla kaydedilir. */
function cihazId(): string {
  let id = localStorage.getItem(CIHAZ_ANAHTARI);
  if (!id) {
    id = yeniKimlik();
    localStorage.setItem(CIHAZ_ANAHTARI, id);
  }
  return id;
}

export const token = {
  al: () => localStorage.getItem(TOKEN_ANAHTARI),
  yaz: (t: string | null) => (t ? localStorage.setItem(TOKEN_ANAHTARI, t) : localStorage.removeItem(TOKEN_ANAHTARI)),
};

export class IstekHatasi extends Error {
  constructor(
    public durum: number,
    public govde: ApiHatasi,
  ) {
    super(govde.hata);
  }
  get onayGerekli() {
    return this.govde.kod === 'ONAY_GEREKLI';
  }
}

let oturumDustu: () => void = () => {};
export const oturumDusunce = (fn: () => void) => (oturumDustu = fn);

export interface IstekSecenekleri {
  /** Aynı işlemin tekrar denemelerinde aynı kalan kimlik; sunucu işlemi bir kez yapar */
  istekId?: string;
  /** Başka bir oturum adına gönderim (tablette bekleyen siparişler, siparişi giren garson adına gider) */
  token?: string;
  /** Ağ hatasında kaç kez yeniden denensin */
  deneme?: number;
}

/** Wi-Fi kısa süre koparsa istek kaybolmasın: artan aralıklarla yeniden denenir */
const BEKLEMELER = [400, 800, 1500, 2500, 3500];
const ZAMAN_ASIMI_MS = 8000;
const bekle = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function istek<T>(yontem: string, yol: string, govde?: unknown, sec: IstekSecenekleri = {}): Promise<T> {
  const basliklar: Record<string, string> = { 'x-cihaz-id': cihazId() };
  const t = sec.token ?? token.al();
  if (t) basliklar.authorization = `Bearer ${t}`;
  if (govde !== undefined) basliklar['content-type'] = 'application/json';
  // Değişiklik yapan her istek bir kimlik taşır: yanıt yolda kaybolup tekrar gönderilse bile bir kez işlenir
  if (yontem !== 'GET') basliklar['x-istek-id'] = sec.istekId ?? yeniKimlik();
  const denemeSayisi = sec.deneme ?? BEKLEMELER.length;
  let r: Response | undefined;
  for (let i = 0; ; i++) {
    const kes = new AbortController();
    const zamanlayici = setTimeout(() => kes.abort(), ZAMAN_ASIMI_MS);
    try {
      r = await fetch(`/api${yol}`, {
        method: yontem,
        headers: basliklar,
        body: govde === undefined ? undefined : JSON.stringify(govde),
        signal: kes.signal,
      });
      break;
    } catch {
      if (i >= denemeSayisi) throw new IstekHatasi(0, { hata: 'Sunucuya ulaşılamıyor. Wi-Fi bağlantısını kontrol edin.' });
      await bekle(BEKLEMELER[Math.min(i, BEKLEMELER.length - 1)]);
    } finally {
      clearTimeout(zamanlayici);
    }
  }
  const veri = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (!r.ok) {
    if (r.status === 401 && yol !== '/oturum/giris' && !sec.token) oturumDustu();
    throw new IstekHatasi(r.status, veri ?? { hata: `Hata (${r.status})` });
  }
  return veri as T;
}

export const api = {
  get: <T>(yol: string) => istek<T>('GET', yol),
  post: <T>(yol: string, govde: unknown = {}, sec?: IstekSecenekleri) => istek<T>('POST', yol, govde, sec),
  patch: <T>(yol: string, govde: unknown) => istek<T>('PATCH', yol, govde),
  delete: <T>(yol: string) => istek<T>('DELETE', yol),
};

type Dinleyici = (o: YayinOlayi) => void;
type BaglantiDinleyici = (bagli: boolean) => void;

/** Sunucudan anlık değişiklikleri dinler; bağlantı koparsa artan aralıklarla yeniden bağlanır. */
class Canli {
  private ws: WebSocket | null = null;
  private dinleyiciler = new Set<Dinleyici>();
  private baglantiDinleyicileri = new Set<BaglantiDinleyici>();
  private bekleme = 1000;
  private zamanlayici: number | undefined;
  private aktif = false;
  private nabizZamanlayici: number | undefined;
  bagli = false;

  /** Sunucu 10 sn'de bir sinyal yollar; 25 sn ses gelmezse bağlantı kopmuş sayılır ve yeniden kurulur */
  private nabizBekle(ws: WebSocket) {
    clearTimeout(this.nabizZamanlayici);
    this.nabizZamanlayici = window.setTimeout(() => {
      if (this.ws !== ws) return;
      // Ağ tamamen gittiğinde tarayıcı kapanışı geç fark edebilir; beklemeden yeniden bağlan
      ws.onclose = null;
      ws.close();
      this.koptu();
    }, 25_000);
  }

  baslat() {
    this.aktif = true;
    this.baglan();
    if (!this.agDinleniyor) {
      this.agDinleniyor = true;
      // Tablet Wi-Fi'ye yeniden bağlanınca beklemeden bağlan
      window.addEventListener('online', () => {
        if (!this.aktif || this.ws) return;
        clearTimeout(this.zamanlayici);
        this.bekleme = 1000;
        this.baglan();
      });
    }
  }
  private agDinleniyor = false;

  durdur() {
    this.aktif = false;
    clearTimeout(this.zamanlayici);
    clearTimeout(this.nabizZamanlayici);
    this.ws?.close();
    this.ws = null;
  }

  private baglan() {
    const t = token.al();
    if (!this.aktif || !t) return;
    const protokol = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${protokol}://${location.host}/ws?token=${encodeURIComponent(t)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.bekleme = 1000;
      this.durumDegisti(true);
      this.nabizBekle(ws);
      // Bağlantı koptuğu sürede kaçan değişiklikler için tüm ekranları tazele
      this.dinleyiciler.forEach((d) => d({ tip: 'yenile' }));
    };
    ws.onmessage = (m) => {
      this.nabizBekle(ws);
      const o = JSON.parse(m.data) as YayinOlayi;
      if (o.tip === 'nabiz') return;
      this.dinleyiciler.forEach((d) => d(o));
    };
    ws.onclose = () => {
      if (this.ws === ws) this.koptu();
    };
  }

  private koptu() {
    this.ws = null;
    clearTimeout(this.nabizZamanlayici);
    this.durumDegisti(false);
    if (!this.aktif) return;
    clearTimeout(this.zamanlayici);
    this.zamanlayici = window.setTimeout(() => this.baglan(), this.bekleme);
    this.bekleme = Math.min(this.bekleme * 2, 10000);
  }

  private durumDegisti(b: boolean) {
    this.bagli = b;
    this.baglantiDinleyicileri.forEach((d) => d(b));
  }

  dinle(d: Dinleyici) {
    this.dinleyiciler.add(d);
    return () => void this.dinleyiciler.delete(d);
  }

  baglantiyiDinle(d: BaglantiDinleyici) {
    this.baglantiDinleyicileri.add(d);
    return () => void this.baglantiDinleyicileri.delete(d);
  }
}

export const canli = new Canli();

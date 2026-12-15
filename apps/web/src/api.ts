import type { ApiHatasi, YayinOlayi } from '@marangoz/shared';

const TOKEN_ANAHTARI = 'marangoz.token';
const CIHAZ_ANAHTARI = 'marangoz.cihaz';

/** Her tarayıcı/tablet kalıcı bir cihaz kimliği taşır; işlemler hangi cihazdan yapıldığıyla kaydedilir. */
function cihazId(): string {
  let id = localStorage.getItem(CIHAZ_ANAHTARI);
  if (!id) {
    id = crypto.randomUUID();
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

async function istek<T>(yontem: string, yol: string, govde?: unknown): Promise<T> {
  const basliklar: Record<string, string> = { 'x-cihaz-id': cihazId() };
  const t = token.al();
  if (t) basliklar.authorization = `Bearer ${t}`;
  if (govde !== undefined) basliklar['content-type'] = 'application/json';
  let r: Response;
  try {
    r = await fetch(`/api${yol}`, { method: yontem, headers: basliklar, body: govde === undefined ? undefined : JSON.stringify(govde) });
  } catch {
    throw new IstekHatasi(0, { hata: 'Sunucuya ulaşılamıyor. Wi-Fi bağlantısını kontrol edin.' });
  }
  const veri = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (!r.ok) {
    if (r.status === 401 && yol !== '/oturum/giris') oturumDustu();
    throw new IstekHatasi(r.status, veri ?? { hata: `Hata (${r.status})` });
  }
  return veri as T;
}

export const api = {
  get: <T>(yol: string) => istek<T>('GET', yol),
  post: <T>(yol: string, govde: unknown = {}) => istek<T>('POST', yol, govde),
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
  bagli = false;

  baslat() {
    this.aktif = true;
    this.baglan();
  }

  durdur() {
    this.aktif = false;
    clearTimeout(this.zamanlayici);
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
      // Bağlantı koptuğu sürede kaçan değişiklikler için her şeyi tazele
      this.dinleyiciler.forEach((d) => d({ tip: 'salon' }));
      this.dinleyiciler.forEach((d) => d({ tip: 'mutfak', istasyon_idleri: [] }));
      this.dinleyiciler.forEach((d) => d({ tip: 'vardiya' }));
    };
    ws.onmessage = (m) => {
      const o = JSON.parse(m.data) as YayinOlayi;
      this.dinleyiciler.forEach((d) => d(o));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.durumDegisti(false);
      if (!this.aktif) return;
      this.zamanlayici = window.setTimeout(() => this.baglan(), this.bekleme);
      this.bekleme = Math.min(this.bekleme * 2, 15000);
    };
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

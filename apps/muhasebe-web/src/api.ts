const TOKEN_ANAHTARI = 'marangoz.muhasebe.token';

export const token = {
  al: () => localStorage.getItem(TOKEN_ANAHTARI),
  yaz: (t: string | null) => (t ? localStorage.setItem(TOKEN_ANAHTARI, t) : localStorage.removeItem(TOKEN_ANAHTARI)),
};

export class IstekHatasi extends Error {
  constructor(
    public durum: number,
    public kod?: string,
    mesaj?: string,
  ) {
    super(mesaj);
  }
}

let oturumDustu: () => void = () => {};
export const oturumDusunce = (fn: () => void) => (oturumDustu = fn);

async function istek<T>(yontem: string, yol: string, govde?: unknown): Promise<T> {
  const basliklar: Record<string, string> = {};
  const t = token.al();
  if (t) basliklar.authorization = `Bearer ${t}`;
  if (govde !== undefined) basliklar['content-type'] = 'application/json';
  let r: Response;
  try {
    r = await fetch(`/api${yol}`, { method: yontem, headers: basliklar, body: govde === undefined ? undefined : JSON.stringify(govde) });
  } catch {
    throw new IstekHatasi(0, undefined, 'Sunucuya ulaşılamıyor. Muhasebe sunucusunun açık olduğunu kontrol edin.');
  }
  const veri = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (!r.ok) {
    if (r.status === 401 && !yol.startsWith('/oturum/giris')) oturumDustu();
    throw new IstekHatasi(r.status, veri?.kod, veri?.hata ?? `Hata (${r.status})`);
  }
  return veri as T;
}

export const api = {
  get: <T>(yol: string) => istek<T>('GET', yol),
  post: <T>(yol: string, govde: unknown = {}) => istek<T>('POST', yol, govde),
  put: <T>(yol: string, govde: unknown) => istek<T>('PUT', yol, govde),
  patch: <T>(yol: string, govde: unknown) => istek<T>('PATCH', yol, govde),
};

/** Oturum gerektiren bir dosyayı (ör. yüklenen fatura) yeni sekmede açar */
export async function dosyaAc(yol: string) {
  const sekme = window.open('', '_blank');
  const r = await fetch(`/api${yol}`, { headers: { authorization: `Bearer ${token.al()}` } });
  if (!r.ok) {
    sekme?.close();
    throw new IstekHatasi(r.status, undefined, 'Dosya açılamadı');
  }
  const url = URL.createObjectURL(await r.blob());
  if (sekme) sekme.location.href = url;
  else window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Dosyayı base64 metne çevirir (yükleme için) */
export const base64Oku = (f: File) =>
  new Promise<string>((coz, reddet) => {
    const r = new FileReader();
    r.onload = () => coz(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reddet(new Error('Dosya okunamadı'));
    r.readAsDataURL(f);
  });

export const usd = (x: number) => `${x.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

/** "2026-12-15" -> "15.12.2026" */
export const trTarih = (t: string | null | undefined) => (t ? t.slice(0, 10).split('-').reverse().join('.') : '');
export const trZaman = (t: string | null | undefined) =>
  t ? new Date(t).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '';

/** Türkiye saatine göre bugün */
export const bugun = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());

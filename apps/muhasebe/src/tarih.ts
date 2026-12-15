/** Türkiye saatine göre tarih yardımcıları. Defter tarihleri "YYYY-AA-GG" metnidir. */

const bicim = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Verilen anın Türkiye'deki tarihi */
export function yerelTarih(an: Date | string): string {
  return bicim.format(typeof an === 'string' ? new Date(an) : an);
}

export const bugun = () => yerelTarih(new Date());

export function tarihGecerli(t: unknown): t is string {
  if (typeof t !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
  const d = new Date(`${t}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t;
}

/** "2026-12" -> ["2026-12-01", "2026-12-31"] */
export function ayAraligi(donem: string): [string, string] {
  const [y, m] = donem.split('-').map(Number);
  const son = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${donem}-01`, `${donem}-${String(son).padStart(2, '0')}`];
}

export function donemGecerli(d: unknown): d is string {
  return typeof d === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(d);
}

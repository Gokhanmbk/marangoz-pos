/**
 * Tüm tutarlar kuruş cinsinden tam sayıdır (12,50 TL = 1250).
 * Menü fiyatları KDV dahildir; KDV tutarı dahil fiyattan ayrıştırılır.
 */

/** KDV dahil tutarın içindeki KDV'yi hesaplar (kuruşa yuvarlanır). */
export function kdvAyristir(kdvDahilTutar: number, oran: number): number {
  if (oran <= 0) return 0;
  return Math.round((kdvDahilTutar * oran) / (100 + oran));
}

/** Bir tutarı ağırlıklara göre, toplamı birebir koruyarak paylaştırır. */
export function oranlaDagit(toplam: number, agirliklar: number[]): number[] {
  const agirlikToplami = agirliklar.reduce((a, b) => a + b, 0);
  if (agirlikToplami <= 0) return agirliklar.map(() => 0);
  const paylar = agirliklar.map((a) => Math.floor((toplam * a) / agirlikToplami));
  let kalan = toplam - paylar.reduce((a, b) => a + b, 0);
  // Kalan kuruşları en büyük ağırlıklılardan başlayarak dağıt
  const sira = agirliklar.map((a, i) => ({ a, i })).sort((x, y) => y.a - x.a);
  for (let k = 0; kalan > 0; k = (k + 1) % sira.length) {
    paylar[sira[k].i] += 1;
    kalan -= 1;
  }
  return paylar;
}

const tlBicim = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 125050 -> "1.250,50 ₺" */
export function tl(kurus: number): string {
  return `${tlBicim.format(kurus / 100)} ₺`;
}

/** "12,50" veya "12.5" -> 1250; geçersizse null */
export function kurusaCevir(metin: string): number | null {
  const temiz = metin.trim().replace(/\s|₺/g, '');
  if (!temiz) return null;
  const normal = temiz.includes(',') ? temiz.replace(/\./g, '').replace(',', '.') : temiz;
  if (!/^\d+(\.\d{1,2})?$/.test(normal)) return null;
  return Math.round(parseFloat(normal) * 100);
}

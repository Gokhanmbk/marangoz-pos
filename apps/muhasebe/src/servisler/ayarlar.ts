import type { MuhasebeAyarlari } from '@marangoz/shared';
import type { Baglanti } from '../db';
import { gecersiz } from '../hatalar';
import { type Baglam, yetkiGerekli } from '../baglam';
import { gunlugeYaz } from '../gunluk';
import { hesapBul } from './defter';

export const VARSAYILAN_AYARLAR: MuhasebeAyarlari = {
  // POS satış fişi tahsilatla kuruşu kuruşuna tutuyorsa onaysız deftere geçer
  pos_otomatik_onay: true,
  isletme_unvani: 'Marangoz Bahçe Kafe Turizm İmalat Sanayi ve Ticaret Ltd. Şti.',
  vergi_dairesi: 'Tepecik',
  vergi_no: '6121347192',
  // Kafede POS'tan gelen havale tahsilatlarının ve bankaya yatırılan nakdin gideceği hesap
  varsayilan_banka_hesabi: '102.01',
  // Claude ajanları: anahtar tanımlıysa açık; aylık harcama sınırı (USD)
  ajanlar_acik: true,
  ajan_aylik_butce_usd: 30,
};

export async function ayarlariOku(c: Baglanti): Promise<MuhasebeAyarlari> {
  const r = await c.query(`SELECT anahtar, deger FROM ayarlar`);
  const a: any = { ...VARSAYILAN_AYARLAR };
  for (const x of r.rows) if (x.anahtar in a) a[x.anahtar] = x.deger;
  return a;
}

export async function ayarlariYaz(c: Baglanti, b: Baglam, g: Partial<MuhasebeAyarlari>) {
  yetkiGerekli(b, 'ayar.yonet');
  for (const [k, v] of Object.entries(g)) {
    if (!(k in VARSAYILAN_AYARLAR)) throw gecersiz(`Bilinmeyen ayar: ${k}`);
    if (typeof v !== typeof (VARSAYILAN_AYARLAR as any)[k]) throw gecersiz(`Geçersiz değer: ${k}`);
    if (k === 'varsayilan_banka_hesabi') {
      const h = await hesapBul(c, v as string);
      if (!h?.kayit_yapilabilir || !h.kod.startsWith('102.')) throw gecersiz('Varsayılan banka hesabı 102 altında bir alt hesap olmalı');
    }
    if (k === 'ajan_aylik_butce_usd' && !((v as number) >= 0 && (v as number) <= 10000)) throw gecersiz('Aylık bütçe 0 ile 10.000 USD arasında olmalı');
    if (k === 'vergi_no' && !/^\d{10}$/.test(v as string)) throw gecersiz('Vergi no 10 haneli olmalı');
    await c.query(
      `INSERT INTO ayarlar (anahtar, deger) VALUES ($1, $2) ON CONFLICT (anahtar) DO UPDATE SET deger = EXCLUDED.deger, updated_at = now()`,
      [k, JSON.stringify(v)],
    );
  }
  await gunlugeYaz(c, b, 'ayarlar', null, 'guncellendi', g);
}

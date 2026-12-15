import type { Ekstre, GelirTablosu, KdvOzeti, Mizan, MizanSatiri } from '@marangoz/shared';
import { type Baglanti, tekSatir } from '../db';
import { bulunamadi, gecersiz } from '../hatalar';
import { ayAraligi, donemGecerli, tarihGecerli } from '../tarih';
import { cariBul, hesapBul } from './defter';

function aralikDogrula(bas: string, bit: string) {
  if (!tarihGecerli(bas) || !tarihGecerli(bit)) throw gecersiz('Geçersiz tarih aralığı');
  if (bas > bit) throw gecersiz('Başlangıç bitişten sonra olamaz');
}

const altMi = (kod: string, ust: string) => kod === ust || kod.startsWith(ust + '.');

/** Onaylı fişlerden, hesap koduna göre (yalnızca kayıt yapılan hesaplar) borç/alacak toplamları */
async function hesapToplamlari(c: Baglanti, bas: string, bit: string) {
  const r = await c.query(
    `SELECT s.hesap_kodu AS kod, SUM(s.borc)::bigint AS borc, SUM(s.alacak)::bigint AS alacak
     FROM fis_satirlari s JOIN fisler f ON f.id = s.fis_id
     WHERE f.durum = 'onayli' AND f.tarih BETWEEN $1::date AND $2::date
     GROUP BY s.hesap_kodu`,
    [bas, bit],
  );
  return r.rows as Array<{ kod: string; borc: number; alacak: number }>;
}

export async function mizan(c: Baglanti, bas: string, bit: string): Promise<Mizan> {
  aralikDogrula(bas, bit);
  const toplamlar = await hesapToplamlari(c, bas, bit);
  const hesaplar = (await c.query(`SELECT kod, ad FROM hesaplar ORDER BY string_to_array(kod, '.')::int[]`)).rows as Array<{ kod: string; ad: string }>;
  const satirlar: MizanSatiri[] = [];
  for (const h of hesaplar) {
    let borc = 0;
    let alacak = 0;
    for (const t of toplamlar) {
      if (altMi(t.kod, h.kod)) {
        borc += t.borc;
        alacak += t.alacak;
      }
    }
    if (borc === 0 && alacak === 0) continue;
    satirlar.push({
      kod: h.kod,
      ad: h.ad,
      seviye: h.kod.split('.').length - 1,
      borc,
      alacak,
      borc_bakiye: Math.max(borc - alacak, 0),
      alacak_bakiye: Math.max(alacak - borc, 0),
    });
  }
  const ana = satirlar.filter((s) => s.seviye === 0);
  const topla = (k: keyof MizanSatiri) => ana.reduce((a, s) => a + (s[k] as number), 0);
  return {
    baslangic: bas,
    bitis: bit,
    satirlar,
    toplam: { borc: topla('borc'), alacak: topla('alacak'), borc_bakiye: topla('borc_bakiye'), alacak_bakiye: topla('alacak_bakiye') },
  };
}

async function ekstreOlustur(c: Baglanti, baslik: string, kosul: string, deger: unknown, bas: string, bit: string): Promise<Ekstre> {
  aralikDogrula(bas, bit);
  const devir = Number(
    (
      await tekSatir(
        c,
        `SELECT COALESCE(SUM(s.borc - s.alacak), 0)::bigint AS d FROM fis_satirlari s JOIN fisler f ON f.id = s.fis_id
         WHERE f.durum = 'onayli' AND f.tarih < $2::date AND ${kosul}`,
        [deger, bas],
      )
    ).d,
  );
  const r = await c.query(
    `SELECT f.id AS fis_id, f.yevmiye_no, f.tarih, COALESCE(s.aciklama, f.aciklama) AS aciklama, s.hesap_kodu, s.borc, s.alacak
     FROM fis_satirlari s JOIN fisler f ON f.id = s.fis_id
     WHERE f.durum = 'onayli' AND f.tarih BETWEEN $2::date AND $3::date AND ${kosul}
     ORDER BY f.tarih, f.yevmiye_no, s.sira`,
    [deger, bas, bit],
  );
  let bakiye = devir;
  const satirlar = r.rows.map((x) => {
    bakiye += x.borc - x.alacak;
    return { ...x, bakiye };
  });
  return { baslik, devir, satirlar, bakiye };
}

/** Hesap ekstresi (büyük defter). Ana hesap verilirse alt hesaplarıyla birlikte. */
export async function hesapEkstresi(c: Baglanti, kod: string, bas: string, bit: string): Promise<Ekstre> {
  const h = await hesapBul(c, kod);
  if (!h) throw bulunamadi('Hesap bulunamadı');
  return ekstreOlustur(c, `${h.kod} ${h.ad}`, `(s.hesap_kodu = $1 OR s.hesap_kodu LIKE $1 || '.%')`, h.kod, bas, bit);
}

export async function cariEkstresi(c: Baglanti, cariId: string, bas: string, bit: string): Promise<Ekstre> {
  const cari = await cariBul(c, cariId);
  if (!cari) throw bulunamadi('Cari bulunamadı');
  return ekstreOlustur(c, cari.unvan, `s.cari_id = $1`, cariId, bas, bit);
}

/**
 * Basitleştirilmiş gelir tablosu: 6 ve 7 sınıfı hesaplar ana hesap bazında.
 * Resmi gelir tablosu dönem sonu kapanış kayıtlarıyla mali müşavir tarafından hazırlanır.
 */
export async function gelirTablosu(c: Baglanti, bas: string, bit: string): Promise<GelirTablosu> {
  aralikDogrula(bas, bit);
  const r = await c.query(
    `SELECT split_part(s.hesap_kodu, '.', 1) AS kod, h.ad, h.tur, SUM(s.borc)::bigint AS borc, SUM(s.alacak)::bigint AS alacak
     FROM fis_satirlari s JOIN fisler f ON f.id = s.fis_id JOIN hesaplar h ON h.kod = split_part(s.hesap_kodu, '.', 1)
     WHERE f.durum = 'onayli' AND f.tarih BETWEEN $1::date AND $2::date AND left(s.hesap_kodu, 1) IN ('6', '7')
     GROUP BY 1, h.ad, h.tur ORDER BY 1`,
    [bas, bit],
  );
  const gelirler = r.rows.filter((x) => x.tur === 'gelir').map((x) => ({ kod: x.kod, ad: x.ad, tutar: x.alacak - x.borc }));
  const giderler = r.rows.filter((x) => x.tur === 'gider').map((x) => ({ kod: x.kod, ad: x.ad, tutar: x.borc - x.alacak }));
  const gelir_toplami = gelirler.reduce((a, x) => a + x.tutar, 0);
  const gider_toplami = giderler.reduce((a, x) => a + x.tutar, 0);
  return { baslangic: bas, bitis: bit, gelirler, giderler, gelir_toplami, gider_toplami, sonuc: gelir_toplami - gider_toplami };
}

/** Aylık KDV özeti: 391 hesaplanan, 191 indirilecek. Beyanname değil, hazırlık dökümüdür. */
export async function kdvOzeti(c: Baglanti, donem: string): Promise<KdvOzeti> {
  if (!donemGecerli(donem)) throw gecersiz('Dönem YYYY-AA biçiminde olmalı');
  const [bas, bit] = ayAraligi(donem);
  const toplamlar = await hesapToplamlari(c, bas, bit);
  const oranOku = (kod: string) => Number(kod.split('.')[1]);
  const hesaplanan = toplamlar
    .filter((t) => t.kod.startsWith('391.'))
    .map((t) => {
      const oran = oranOku(t.kod);
      const satis = toplamlar.find((x) => x.kod === `600.${t.kod.split('.')[1]}`);
      return { oran, kdv: t.alacak - t.borc, matrah: satis ? satis.alacak - satis.borc : Math.round(((t.alacak - t.borc) * 100) / oran) };
    })
    .sort((a, b) => a.oran - b.oran);
  // %0 satışlar da beyannamede görünür
  const sifir = toplamlar.find((x) => x.kod === '600.00');
  if (sifir) hesaplanan.unshift({ oran: 0, kdv: 0, matrah: sifir.alacak - sifir.borc });
  const indirilecek = toplamlar
    .filter((t) => t.kod.startsWith('191.'))
    .map((t) => {
      const oran = oranOku(t.kod);
      const kdv = t.borc - t.alacak;
      return { oran, kdv, matrah: oran > 0 ? Math.round((kdv * 100) / oran) : 0 };
    })
    .sort((a, b) => a.oran - b.oran);
  const hesaplanan_toplam = hesaplanan.reduce((a, x) => a + x.kdv, 0);
  const indirilecek_toplam = indirilecek.reduce((a, x) => a + x.kdv, 0);
  return { donem, hesaplanan, indirilecek, hesaplanan_toplam, indirilecek_toplam, fark: hesaplanan_toplam - indirilecek_toplam };
}

/** Bir hesap grubunun (alt hesaplarıyla) bugüne kadarki onaylı bakiyesi */
export async function hesapBakiyesi(c: Baglanti, kodlar: string[]): Promise<number> {
  const r = await tekSatir(
    c,
    `SELECT COALESCE(SUM(s.borc - s.alacak), 0)::bigint AS b FROM fis_satirlari s JOIN fisler f ON f.id = s.fis_id
     WHERE f.durum = 'onayli' AND split_part(s.hesap_kodu, '.', 1) = ANY($1)`,
    [kodlar],
  );
  return Number(r.b);
}

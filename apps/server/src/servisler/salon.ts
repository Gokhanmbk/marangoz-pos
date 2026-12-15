import type pg from 'pg';
import type { BolgeOzeti, Menu, MutfakDurumu, MutfakFisi } from '@marangoz/shared';
import { tekSatir } from '../db';
import { bulunamadi, gecersiz } from '../hatalar';
import type { Baglam } from '../baglam';
import { yetkiGerekli } from './oturum';

export async function salonDurumu(db: pg.Pool): Promise<BolgeOzeti[]> {
  const bolgeler = (await db.query(`SELECT id, ad FROM bolgeler WHERE deleted_at IS NULL ORDER BY sira, ad`)).rows;
  const masalar = (
    await db.query(
      `SELECT m.id, m.bolge_id, m.ad, m.kapasite, m.x, m.y, m.genislik, m.yukseklik, m.sekil,
              a.id AS adisyon_id, a.no, a.durum AS adisyon_durumu, a.acilis_zamani, a.kisi_sayisi, p.ad AS garson_adi,
              COALESCE(t.toplam, 0)::int AS toplam, COALESCE(o.odenen, 0)::int AS odenen,
              COALESCE(t.gonderilmemis, 0) > 0 AS gonderilmemis_var
       FROM masalar m
       LEFT JOIN adisyonlar a ON a.masa_id = m.id AND a.durum IN ('acik','hesap_istendi')
       LEFT JOIN personel p ON p.id = a.garson_id
       LEFT JOIN LATERAL (SELECT SUM(tutar) FILTER (WHERE NOT iptal) AS toplam,
                                 COUNT(*) FILTER (WHERE NOT iptal AND mutfaga_gonderim_zamani IS NULL) AS gonderilmemis
                          FROM adisyon_satirlari WHERE adisyon_id = a.id AND deleted_at IS NULL) t ON true
       LEFT JOIN LATERAL (SELECT SUM(tutar) AS odenen FROM odemeler WHERE adisyon_id = a.id AND NOT iptal) o ON true
       WHERE m.deleted_at IS NULL ORDER BY m.ad`,
    )
  ).rows;
  return bolgeler.map((b) => ({
    id: b.id,
    ad: b.ad,
    masalar: masalar
      .filter((m) => m.bolge_id === b.id)
      .sort((x, y) => x.ad.localeCompare(y.ad, 'tr', { numeric: true }))
      .map((m) => ({
        id: m.id,
        ad: m.ad,
        kapasite: m.kapasite,
        x: m.x,
        y: m.y,
        genislik: m.genislik,
        yukseklik: m.yukseklik,
        sekil: m.sekil,
        durum: !m.adisyon_id ? 'bos' : m.adisyon_durumu === 'hesap_istendi' ? 'hesap_istendi' : 'dolu',
        adisyon: m.adisyon_id
          ? {
              id: m.adisyon_id,
              no: m.no,
              toplam: m.toplam,
              kalan: m.toplam - m.odenen,
              garson_adi: m.garson_adi,
              acilis_zamani: m.acilis_zamani,
              kisi_sayisi: m.kisi_sayisi,
              gonderilmemis_var: m.gonderilmemis_var,
            }
          : null,
      })),
  }));
}

/** Masasız açık adisyonlar (paket ve gel-al) */
export async function acikPaketler(db: pg.Pool) {
  return (
    await db.query(
      `SELECT a.id, a.no, a.tur, a.musteri_adi, a.acilis_zamani, p.ad AS garson_adi,
              COALESCE((SELECT SUM(tutar) FROM adisyon_satirlari WHERE adisyon_id = a.id AND NOT iptal), 0)::int AS toplam
       FROM adisyonlar a JOIN personel p ON p.id = a.garson_id
       WHERE a.masa_id IS NULL AND a.durum IN ('acik','hesap_istendi') ORDER BY a.acilis_zamani`,
    )
  ).rows;
}

export async function menuGetir(db: pg.Pool): Promise<Menu> {
  const [kategoriler, urunler, gruplar, secenekler] = await Promise.all([
    db.query(`SELECT id, ad, renk FROM kategoriler WHERE deleted_at IS NULL ORDER BY sira, ad`),
    db.query(
      `SELECT u.id, u.kategori_id, u.ad, u.fiyat, u.kdv_orani, u.istasyon_id,
              COALESCE(array_agg(ug.grup_id ORDER BY ug.sira) FILTER (WHERE ug.grup_id IS NOT NULL), '{}') AS secenek_grubu_idleri
       FROM urunler u LEFT JOIN urun_secenek_gruplari ug ON ug.urun_id = u.id
       WHERE u.aktif AND u.deleted_at IS NULL GROUP BY u.id ORDER BY u.sira, u.ad`,
    ),
    db.query(`SELECT id, ad, coklu, zorunlu FROM secenek_gruplari WHERE deleted_at IS NULL ORDER BY ad`),
    db.query(`SELECT id, grup_id, ad, ek_fiyat FROM secenekler WHERE deleted_at IS NULL ORDER BY sira, ad`),
  ]);
  return {
    kategoriler: kategoriler.rows,
    urunler: urunler.rows,
    secenek_gruplari: gruplar.rows.map((g) => ({
      ...g,
      secenekler: secenekler.rows.filter((s) => s.grup_id === g.id).map(({ grup_id, ...s }) => s),
    })),
  };
}

export async function istasyonlar(db: pg.Pool) {
  return (await db.query(`SELECT id, ad, ekran_var, yazici_ip, yazici_port, yedek_yazici_ip, yedek_yazici_port FROM istasyonlar WHERE deleted_at IS NULL ORDER BY sira, ad`)).rows;
}

/** İstasyon ekranı: gönderilmiş, henüz servis edilmemiş ürünler, adisyona göre gruplanmış */
export async function mutfakFisleri(db: pg.Pool, istasyonId: string): Promise<MutfakFisi[]> {
  const r = await db.query(
    `SELECT s.id, s.urun_adi, s.miktar, s.notu, s.mutfak_durumu, s.mutfaga_gonderim_zamani,
            a.id AS adisyon_id, a.no, a.tur, m.ad AS masa_adi, p.ad AS garson_adi,
            COALESCE((SELECT array_agg(ss.ad ORDER BY ss.ad) FROM satir_secenekleri ss WHERE ss.satir_id = s.id), '{}') AS secenekler
     FROM adisyon_satirlari s JOIN adisyonlar a ON a.id = s.adisyon_id
     LEFT JOIN masalar m ON m.id = a.masa_id JOIN personel p ON p.id = a.garson_id
     WHERE s.istasyon_id = $1 AND s.mutfaga_gonderim_zamani IS NOT NULL AND NOT s.iptal
       AND s.mutfak_durumu <> 'servis' AND s.deleted_at IS NULL
     ORDER BY s.mutfaga_gonderim_zamani, s.id`,
    [istasyonId],
  );
  const fisler = new Map<string, MutfakFisi>();
  for (const s of r.rows) {
    // Aynı adisyonun ayrı zamanlarda gönderilen siparişleri ayrı fiş olarak görünür
    const anahtar = `${s.adisyon_id}|${new Date(s.mutfaga_gonderim_zamani).toISOString()}`;
    let f = fisler.get(anahtar);
    if (!f) {
      f = { adisyon_id: s.adisyon_id, adisyon_no: s.no, masa_adi: s.masa_adi, tur: s.tur, garson_adi: s.garson_adi, satirlar: [] };
      fisler.set(anahtar, f);
    }
    f.satirlar.push({
      id: s.id,
      urun_adi: s.urun_adi,
      miktar: s.miktar,
      secenekler: s.secenekler,
      not: s.notu,
      mutfak_durumu: s.mutfak_durumu,
      gonderim_zamani: s.mutfaga_gonderim_zamani,
    });
  }
  return [...fisler.values()];
}

const SIRADAKI: Record<MutfakDurumu, MutfakDurumu[]> = {
  bekliyor: ['hazirlaniyor', 'hazir'],
  hazirlaniyor: ['hazir', 'bekliyor'],
  hazir: ['servis', 'hazirlaniyor'],
  servis: [],
};

export async function mutfakDurumuDegistir(c: pg.PoolClient, b: Baglam, satirIdleri: string[], durum: MutfakDurumu) {
  yetkiGerekli(b, 'mutfak.gor');
  if (satirIdleri.length === 0) throw gecersiz('Satır seçilmedi');
  const istasyonlar = new Set<string>();
  for (const id of satirIdleri) {
    const s = await tekSatir(
      c,
      `SELECT id, mutfak_durumu, istasyon_id FROM adisyon_satirlari
       WHERE id = $1 AND mutfaga_gonderim_zamani IS NOT NULL AND NOT iptal FOR UPDATE`,
      [id],
    );
    if (!s) throw bulunamadi('Satır bulunamadı');
    if (s.mutfak_durumu === durum) continue;
    if (!SIRADAKI[s.mutfak_durumu as MutfakDurumu].includes(durum)) throw gecersiz('Geçersiz durum değişikliği');
    await c.query(
      `UPDATE adisyon_satirlari SET mutfak_durumu = $2,
         hazir_zamani = CASE WHEN $2 = 'hazir' THEN now() ELSE hazir_zamani END,
         servis_zamani = CASE WHEN $2 = 'servis' THEN now() ELSE servis_zamani END
       WHERE id = $1`,
      [id, durum],
    );
    if (s.istasyon_id) istasyonlar.add(s.istasyon_id);
  }
  return [...istasyonlar];
}

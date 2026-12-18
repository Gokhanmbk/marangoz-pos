import type pg from 'pg';
import type { Vardiya, VardiyaRaporu } from '@marangoz/shared';
import { tekSatir, yeniId } from '../db';
import { bulunamadi, cakisma, gecersiz } from '../hatalar';
import { denetimYaz } from '../olaylar';
import type { Baglam } from '../baglam';
import { yetkiGerekli } from './oturum';

type C = pg.PoolClient | pg.Pool;

export async function aktifVardiya(c: C): Promise<{ id: string; acilis_nakdi: number } | null> {
  return tekSatir(c, `SELECT id, acilis_nakdi FROM vardiyalar WHERE durum = 'acik' AND deleted_at IS NULL`);
}

const VARDIYA_SQL = `SELECT v.id, v.durum, v.acilis_zamani, v.kapanis_zamani, v.acilis_nakdi, p.ad AS acan_adi,
  v.beklenen_nakit, v.sayilan_nakit, v.fark FROM vardiyalar v JOIN personel p ON p.id = v.acan_personel_id`;

export async function aktifVardiyaDetayi(c: C): Promise<Vardiya | null> {
  return tekSatir(c, `${VARDIYA_SQL} WHERE v.durum = 'acik'`);
}

export async function vardiyaAc(c: pg.PoolClient, b: Baglam, acilisNakdi: number): Promise<string> {
  yetkiGerekli(b, 'vardiya.yonet');
  if (!Number.isInteger(acilisNakdi) || acilisNakdi < 0) throw gecersiz('Geçersiz açılış nakdi');
  if (await aktifVardiya(c)) throw cakisma('Zaten açık bir vardiya var');
  const id = yeniId();
  await c.query(
    `INSERT INTO vardiyalar (id, acan_personel_id, acilis_nakdi, created_by, device_id) VALUES ($1,$2,$3,$2,$4)`,
    [id, b.personel.id, acilisNakdi, b.cihazId],
  );
  // Vardiya yokken açılmış masalar bu vardiyaya bağlanır
  await c.query(`UPDATE adisyonlar SET vardiya_id = $1 WHERE durum IN ('acik','hesap_istendi') AND vardiya_id IS NULL`, [id]);
  await denetimYaz(c, b, 'vardiyalar', id, 'acildi', null, { acilis_nakdi: acilisNakdi });
  return id;
}

/** Kasadaki beklenen nakit: açılış + nakit tahsilat + para girişleri - masraf/avans/bankaya yatırma */
async function beklenenNakit(c: C, vardiyaId: string): Promise<number> {
  const r = await tekSatir(
    c,
    `SELECT v.acilis_nakdi
       + COALESCE((SELECT SUM(tutar) FROM odemeler WHERE vardiya_id = v.id AND yontem = 'nakit' AND NOT iptal), 0)
       + COALESCE((SELECT SUM(CASE WHEN tur = 'para_girisi' THEN tutar ELSE -tutar END)
                   FROM kasa_hareketleri WHERE vardiya_id = v.id AND deleted_at IS NULL), 0) AS beklenen
     FROM vardiyalar v WHERE v.id = $1`,
    [vardiyaId],
  );
  return Number(r.beklenen);
}

export async function vardiyaKapat(c: pg.PoolClient, b: Baglam, sayilanNakit: number, aciklama?: string) {
  yetkiGerekli(b, 'vardiya.yonet');
  if (!Number.isInteger(sayilanNakit) || sayilanNakit < 0) throw gecersiz('Geçersiz sayım tutarı');
  const v = await tekSatir(c, `SELECT id FROM vardiyalar WHERE durum = 'acik' FOR UPDATE`);
  if (!v) throw cakisma('Açık vardiya yok');
  const acik = await tekSatir(
    c,
    `SELECT COUNT(*)::int AS adet FROM adisyonlar WHERE durum IN ('acik','hesap_istendi') AND deleted_at IS NULL`,
  );
  if (acik.adet > 0) throw cakisma(`${acik.adet} açık adisyon var. Vardiya kapatılmadan önce hesaplar kapatılmalı.`);
  const beklenen = await beklenenNakit(c, v.id);
  await c.query(
    `UPDATE vardiyalar SET durum = 'kapali', kapanis_zamani = now(), kapatan_personel_id = $2,
       beklenen_nakit = $3::int, sayilan_nakit = $4::int, fark = $4::int - $3::int, aciklama = $5 WHERE id = $1`,
    [v.id, b.personel.id, beklenen, sayilanNakit, aciklama ?? null],
  );
  await denetimYaz(c, b, 'vardiyalar', v.id, 'kapandi', null, {
    beklenen_nakit: beklenen,
    sayilan_nakit: sayilanNakit,
    fark: sayilanNakit - beklenen,
  });
  return { id: v.id, beklenen_nakit: beklenen, sayilan_nakit: sayilanNakit, fark: sayilanNakit - beklenen };
}

export async function kasaHareketiEkle(
  c: pg.PoolClient,
  b: Baglam,
  g: { tur: 'masraf' | 'avans' | 'bankaya_yatirma' | 'para_girisi'; tutar: number; aciklama: string; belge_no?: string },
) {
  yetkiGerekli(b, 'kasa.hareket');
  if (!Number.isInteger(g.tutar) || g.tutar <= 0) throw gecersiz('Geçersiz tutar');
  if (!g.aciklama?.trim()) throw gecersiz('Açıklama girilmeli');
  const v = await aktifVardiya(c);
  if (!v) throw cakisma('Açık vardiya yok');
  const id = yeniId();
  await c.query(
    `INSERT INTO kasa_hareketleri (id, vardiya_id, personel_id, tur, tutar, aciklama, belge_no, created_by, device_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$3,$8)`,
    [id, v.id, b.personel.id, g.tur, g.tutar, g.aciklama.trim(), g.belge_no ?? null, b.cihazId],
  );
  await denetimYaz(c, b, 'kasa_hareketleri', id, 'eklendi', null, g);
  return id;
}

export async function vardiyaRaporu(c: C, vardiyaId: string): Promise<VardiyaRaporu> {
  const vardiya = await tekSatir<Vardiya>(c, `${VARDIYA_SQL} WHERE v.id = $1`, [vardiyaId]);
  if (!vardiya) throw bulunamadi('Vardiya bulunamadı');

  const kapaliSatirlar = `FROM adisyon_satirlari s JOIN adisyonlar a ON a.id = s.adisyon_id
    WHERE a.vardiya_id = $1 AND a.durum = 'kapali' AND s.deleted_at IS NULL`;

  const [ozet, odeme, hareket, satirOzet, enCok, personel, kdv, okc] = await Promise.all([
    tekSatir(
      c,
      `SELECT COUNT(*) FILTER (WHERE durum = 'kapali')::int AS adisyon_sayisi,
              COUNT(*) FILTER (WHERE durum IN ('acik','hesap_istendi'))::int AS acik_adisyon_sayisi
       FROM adisyonlar WHERE vardiya_id = $1 AND deleted_at IS NULL`,
      [vardiyaId],
    ),
    c.query(
      `SELECT yontem, SUM(tutar)::int AS tutar, COUNT(*)::int AS adet FROM odemeler
       WHERE vardiya_id = $1 AND NOT iptal GROUP BY yontem ORDER BY tutar DESC`,
      [vardiyaId],
    ),
    c.query(
      `SELECT tur, tutar, aciklama, created_at AS zaman FROM kasa_hareketleri
       WHERE vardiya_id = $1 AND deleted_at IS NULL ORDER BY created_at`,
      [vardiyaId],
    ),
    tekSatir(
      c,
      `SELECT COALESCE(SUM(s.tutar) FILTER (WHERE NOT s.iptal), 0)::int AS ciro,
              COALESCE(SUM(s.brut_tutar) FILTER (WHERE s.ikram AND NOT s.iptal), 0)::int AS ikram_toplami,
              COALESCE(SUM(s.brut_tutar) FILTER (WHERE s.iptal AND s.mutfaga_gonderim_zamani IS NOT NULL), 0)::int AS iptal_toplami,
              COALESCE(SUM(s.indirim_tutari) FILTER (WHERE NOT s.iptal), 0)::int AS indirim_toplami
       ${kapaliSatirlar}`,
      [vardiyaId],
    ),
    c.query(
      `SELECT s.urun_adi, SUM(s.miktar)::int AS miktar, SUM(s.tutar)::int AS tutar ${kapaliSatirlar} AND NOT s.iptal
       GROUP BY s.urun_adi ORDER BY miktar DESC, tutar DESC LIMIT 10`,
      [vardiyaId],
    ),
    c.query(
      `SELECT p.ad, COUNT(DISTINCT a.id)::int AS adisyon_sayisi, COALESCE(SUM(s.tutar) FILTER (WHERE NOT s.iptal), 0)::int AS ciro
       FROM adisyonlar a JOIN personel p ON p.id = a.garson_id
       LEFT JOIN adisyon_satirlari s ON s.adisyon_id = a.id AND s.deleted_at IS NULL
       WHERE a.vardiya_id = $1 AND a.durum = 'kapali' GROUP BY p.ad ORDER BY ciro DESC`,
      [vardiyaId],
    ),
    c.query(
      `SELECT s.kdv_orani AS oran, SUM(s.tutar - s.kdv_tutari)::int AS matrah, SUM(s.kdv_tutari)::int AS kdv
       ${kapaliSatirlar} AND NOT s.iptal GROUP BY s.kdv_orani ORDER BY s.kdv_orani`,
      [vardiyaId],
    ),
    // Yazar kasa başına: vardiya sonunda her cihazın Z raporuyla karşılaştırılır
    c.query(
      `SELECT k.id, k.ad, k.banka, COUNT(*)::int AS fis_sayisi, SUM(o.tutar)::int AS tutar,
              COALESCE(SUM(o.tutar) FILTER (WHERE o.yontem = 'nakit'), 0)::int AS nakit,
              COALESCE(SUM(o.tutar) FILTER (WHERE o.yontem <> 'nakit'), 0)::int AS kart,
              array_remove(array_agg(DISTINCT o.z_no), NULL) AS z_nolari
       FROM odemeler o JOIN okc_cihazlari k ON k.id = o.okc_cihaz_id
       WHERE o.vardiya_id = $1 AND NOT o.iptal GROUP BY k.id, k.ad, k.banka ORDER BY k.ad`,
      [vardiyaId],
    ),
  ]);

  return {
    vardiya,
    ciro: satirOzet.ciro,
    adisyon_sayisi: ozet.adisyon_sayisi,
    acik_adisyon_sayisi: ozet.acik_adisyon_sayisi,
    odeme_dokumu: odeme.rows,
    kasa_hareketleri: hareket.rows,
    beklenen_nakit: await beklenenNakit(c, vardiyaId),
    ikram_toplami: satirOzet.ikram_toplami,
    iptal_toplami: satirOzet.iptal_toplami,
    indirim_toplami: satirOzet.indirim_toplami,
    en_cok_satanlar: enCok.rows,
    personel: personel.rows,
    kdv_dokumu: kdv.rows,
    okc_dokumu: okc.rows,
  };
}

import type pg from 'pg';
import { z } from 'zod';
import { islem, yeniId, type Db } from './db';
import { denetimYaz } from './olaylar';

const secenekGrubu = z.object({
  ad: z.string().min(1),
  coklu: z.boolean(),
  zorunlu: z.boolean(),
  secenekler: z.array(z.object({ ad: z.string().min(1), ek_fiyat: z.number().int() })).min(1),
});

export const menuDosyasi = z.object({
  aciklama: z.string().optional(),
  kategoriler: z.array(
    z.object({
      ad: z.string().min(1),
      renk: z.string().regex(/^#[0-9a-f]{6}$/i).default('#3F7D34'),
      urunler: z.array(
        z.object({
          ad: z.string().min(1),
          fiyat: z.number().int().nonnegative(),
          kdv_orani: z.union([z.literal(0), z.literal(1), z.literal(10), z.literal(20)]),
          /** İstasyon adı; boşsa ürün doğrudan servis edilir (fiş basılmaz) */
          istasyon: z.string().nullable(),
          secenek_gruplari: z.array(secenekGrubu).default([]),
        }),
      ),
    }),
  ),
});
export type MenuDosyasi = z.infer<typeof menuDosyasi>;

export interface AktarimOzeti {
  kategori_eklenen: number;
  urun_eklenen: number;
  urun_guncellenen: number;
  urun_pasiflesen: number;
  secenek_grubu_eklenen: number;
}

const anahtar = (s: string) => s.trim().toLocaleLowerCase('tr');
const grupImzasi = (g: z.infer<typeof secenekGrubu>) =>
  JSON.stringify([anahtar(g.ad), g.coklu, g.zorunlu, g.secenekler.map((s) => [anahtar(s.ad), s.ek_fiyat])]);

/**
 * Menü dosyasını veritabanına aktarır. Tekrar çalıştırılabilir:
 * ürünler kategori + ad ile eşleşir; var olan güncellenir, yeni olan eklenir,
 * dosyada olmayan ürünler silinmez, satıştan kaldırılır (geçmiş adisyonlar bozulmaz).
 */
export async function menuAktar(db: Db, girdi: unknown): Promise<AktarimOzeti> {
  const menu = menuDosyasi.parse(girdi);
  return islem(db, async (c) => {
    const ozet: AktarimOzeti = { kategori_eklenen: 0, urun_eklenen: 0, urun_guncellenen: 0, urun_pasiflesen: 0, secenek_grubu_eklenen: 0 };

    // İstasyonlar: dosyada geçip veritabanında olmayanlar eklenir
    const istasyonlar = new Map<string, string>();
    for (const r of (await c.query(`SELECT id, ad FROM istasyonlar WHERE deleted_at IS NULL`)).rows) istasyonlar.set(anahtar(r.ad), r.id);
    const istasyonId = async (ad: string | null) => {
      if (!ad) return null;
      let id = istasyonlar.get(anahtar(ad));
      if (!id) {
        id = yeniId();
        await c.query(`INSERT INTO istasyonlar (id, ad, sira) VALUES ($1,$2,$3)`, [id, ad.trim(), istasyonlar.size]);
        istasyonlar.set(anahtar(ad), id);
      }
      return id;
    };

    // Seçenek grupları: aynı ad ve aynı seçeneklerle tanımlı grup yeniden kullanılır
    const gruplar = new Map<string, string>();
    const mevcutGruplar = await c.query(
      `SELECT g.id, g.ad, g.coklu, g.zorunlu,
              json_agg(json_build_object('ad', s.ad, 'ek_fiyat', s.ek_fiyat) ORDER BY s.sira, s.ad) AS secenekler
       FROM secenek_gruplari g JOIN secenekler s ON s.grup_id = g.id AND s.deleted_at IS NULL
       WHERE g.deleted_at IS NULL GROUP BY g.id`,
    );
    for (const g of mevcutGruplar.rows) gruplar.set(grupImzasi(g), g.id);
    const grupId = async (g: z.infer<typeof secenekGrubu>) => {
      const imza = grupImzasi(g);
      let id = gruplar.get(imza);
      if (!id) {
        id = yeniId();
        await c.query(`INSERT INTO secenek_gruplari (id, ad, coklu, zorunlu) VALUES ($1,$2,$3,$4)`, [id, g.ad, g.coklu, g.zorunlu]);
        for (const [i, s] of g.secenekler.entries()) {
          await c.query(`INSERT INTO secenekler (id, grup_id, ad, ek_fiyat, sira) VALUES ($1,$2,$3,$4,$5)`, [yeniId(), id, s.ad, s.ek_fiyat, i]);
        }
        gruplar.set(imza, id);
        ozet.secenek_grubu_eklenen++;
      }
      return id;
    };

    const kategoriler = new Map<string, string>();
    for (const r of (await c.query(`SELECT id, ad FROM kategoriler WHERE deleted_at IS NULL`)).rows) kategoriler.set(anahtar(r.ad), r.id);
    const urunler = new Map<string, { id: string; fiyat: number }>();
    for (const r of (await c.query(`SELECT id, kategori_id, ad, fiyat FROM urunler WHERE deleted_at IS NULL`)).rows) {
      urunler.set(`${r.kategori_id}|${anahtar(r.ad)}`, { id: r.id, fiyat: r.fiyat });
    }

    const gorulenUrunler = new Set<string>();
    const gorulenKategoriler = new Set<string>();
    for (const [ki, k] of menu.kategoriler.entries()) {
      let kid = kategoriler.get(anahtar(k.ad));
      if (kid) {
        await c.query(`UPDATE kategoriler SET sira = $2, renk = $3 WHERE id = $1`, [kid, ki, k.renk]);
      } else {
        kid = yeniId();
        await c.query(`INSERT INTO kategoriler (id, ad, sira, renk) VALUES ($1,$2,$3,$4)`, [kid, k.ad.trim(), ki, k.renk]);
        kategoriler.set(anahtar(k.ad), kid);
        ozet.kategori_eklenen++;
      }
      gorulenKategoriler.add(kid);

      for (const [ui, u] of k.urunler.entries()) {
        const ist = await istasyonId(u.istasyon);
        const mevcut = urunler.get(`${kid}|${anahtar(u.ad)}`);
        let uid: string;
        if (mevcut) {
          uid = mevcut.id;
          await c.query(
            `UPDATE urunler SET fiyat = $2, kdv_orani = $3, istasyon_id = $4, sira = $5, aktif = true WHERE id = $1`,
            [uid, u.fiyat, u.kdv_orani, ist, ui],
          );
          ozet.urun_guncellenen++;
        } else {
          uid = yeniId();
          await c.query(
            `INSERT INTO urunler (id, kategori_id, ad, fiyat, kdv_orani, istasyon_id, sira) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [uid, kid, u.ad.trim(), u.fiyat, u.kdv_orani, ist, ui],
          );
          ozet.urun_eklenen++;
        }
        gorulenUrunler.add(uid);
        await c.query(`DELETE FROM urun_secenek_gruplari WHERE urun_id = $1`, [uid]);
        for (const [gi, g] of u.secenek_gruplari.entries()) {
          await c.query(`INSERT INTO urun_secenek_gruplari (urun_id, grup_id, sira) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [
            uid,
            await grupId(g),
            gi,
          ]);
        }
      }
    }

    // Dosyada olmayan ürünler satıştan kalkar; içi boşalan eski kategoriler gizlenir
    const pasif = await c.query(`UPDATE urunler SET aktif = false WHERE aktif AND deleted_at IS NULL AND NOT (id = ANY($1)) RETURNING id`, [
      [...gorulenUrunler],
    ]);
    ozet.urun_pasiflesen = pasif.rowCount ?? 0;
    await c.query(
      `UPDATE kategoriler SET deleted_at = now() WHERE deleted_at IS NULL AND NOT (id = ANY($1))
         AND NOT EXISTS (SELECT 1 FROM urunler u WHERE u.kategori_id = kategoriler.id AND u.aktif AND u.deleted_at IS NULL)`,
      [[...gorulenKategoriler]],
    );
    // Hiçbir ürünün kullanmadığı seçenek grupları gizlenir
    await c.query(
      `UPDATE secenek_gruplari SET deleted_at = now() WHERE deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM urun_secenek_gruplari ug JOIN urunler u ON u.id = ug.urun_id
                         WHERE ug.grup_id = secenek_gruplari.id AND u.aktif AND u.deleted_at IS NULL)`,
    );

    await denetimYaz(c as pg.PoolClient, null, 'urunler', null, 'menu_aktarildi', null, { ...ozet, aciklama: menu.aciklama ?? null });
    return ozet;
  });
}

import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import type { Bagimliliklar } from '../app';
import { baglamGerekli } from '../app';
import { islem } from '../db';
import type { Baglam } from '../baglam';
import { adisyonDetayi, type IslemSonucu } from '../servisler/adisyon';

export const uuid = z.string().uuid();
export const idParam = z.object({ id: uuid });
export const onaySemasi = z.object({ pin: z.string().optional() }).optional();

/** Tabletin her işlem isteğine koyduğu kimlik; aynı istek tekrar gelirse yeniden işlenmez */
function istekIdOku(req: FastifyRequest): string | null {
  const h = req.headers['x-istek-id'];
  return typeof h === 'string' && uuid.safeParse(h).success ? h : null;
}

/**
 * Bir adisyon işlemini tek veritabanı işleminde çalıştırır. Mutfak fişleri aynı işlemde
 * kalıcı kuyruğa yazılır, sonra basılır; tüm cihazlara değişiklik yayılır ve adisyonun
 * güncel hali döner.
 *
 * Bağlantı kopup tablet aynı isteği (aynı `x-istek-id` ile) tekrar gönderirse işlem
 * ikinci kez yapılmaz, ilk sonucun güncel hali döner: çift sipariş veya çift ödeme olmaz.
 */
export async function adisyonIslemi<T extends IslemSonucu>(
  bag: Bagimliliklar,
  req: FastifyRequest,
  fn: (c: pg.PoolClient, b: Baglam) => Promise<T>,
) {
  const b = baglamGerekli(req);
  const istekId = istekIdOku(req);
  const { sonuc, isIdleri, tekrar } = await islem(bag.db, async (c) => {
    if (istekId) {
      // Aynı istek eşzamanlı gelirse ikincisi birincinin bitmesini burada bekler
      const yeni = await c.query(
        `INSERT INTO islem_kimlikleri (istek_id, personel_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING istek_id`,
        [istekId, b.personel.id],
      );
      if (yeni.rowCount === 0) {
        const eski = await c.query(`SELECT sonuc FROM islem_kimlikleri WHERE istek_id = $1`, [istekId]);
        return { sonuc: eski.rows[0].sonuc as T, isIdleri: [] as string[], tekrar: true };
      }
    }
    const sonuc = await fn(c, b);
    const isIdleri = await bag.kuyruk.ekle(c, sonuc.fisler);
    const { fisler, ...kayit } = sonuc;
    if (istekId) await c.query(`UPDATE islem_kimlikleri SET sonuc = $2 WHERE istek_id = $1`, [istekId, JSON.stringify(kayit)]);
    return { sonuc, isIdleri, tekrar: false };
  });

  const yazdirmaHatalari: string[] = [];
  if (!tekrar) {
    // Sağlam yazıcılar birkaç saniyede basar; arızalı yazıcıyı garson beklemez, fiş kuyrukta kalır
    await Promise.race([bag.kuyruk.isle(), new Promise((r) => setTimeout(r, 2500))]);
    for (const k of await bag.kuyruk.bekleyenler(isIdleri)) {
      yazdirmaHatalari.push(`${k.istasyon_adi} yazıcısı yanıt vermiyor; fiş sırada, yazıcı açılınca basılacak`);
    }
    bag.yayin.gonder({ tip: 'salon' }, { tip: 'adisyon', adisyon_id: sonuc.adisyon_id }, { tip: 'mutfak', istasyon_idleri: [] });
    // Yazıcısı zaten arızalı istasyona yeni fiş eklendiyse kuyruk sayısı tüm cihazlarda tazelensin
    if (yazdirmaHatalari.length > 0) bag.yayin.gonder({ tip: 'yazdirma' });
    if (sonuc.diger_adisyon_id) bag.yayin.gonder({ tip: 'adisyon', adisyon_id: sonuc.diger_adisyon_id });
  }
  const { fisler, ...geri } = sonuc;
  return { ...geri, tekrar, adisyon: await adisyonDetayi(bag.db, sonuc.adisyon_id), yazdirma_hatalari: yazdirmaHatalari };
}

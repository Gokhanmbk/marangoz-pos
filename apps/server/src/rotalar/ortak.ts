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

/**
 * Bir adisyon işlemini tek veritabanı işleminde çalıştırır, ardından mutfak fişlerini basar,
 * tüm cihazlara değişikliği yayar ve adisyonun güncel halini döndürür.
 */
export async function adisyonIslemi<T extends IslemSonucu>(
  bag: Bagimliliklar,
  req: FastifyRequest,
  fn: (c: pg.PoolClient, b: Baglam) => Promise<T>,
) {
  const b = baglamGerekli(req);
  const sonuc = await islem(bag.db, (c) => fn(c, b));
  const yazdirmaHatalari: string[] = [];
  await Promise.all(
    sonuc.fisler.map(async (f) => {
      try {
        await bag.yazici.yazdir(f);
      } catch (e) {
        const mesaj = `${f.istasyon_adi} yazıcısına ulaşılamadı`;
        yazdirmaHatalari.push(mesaj);
        req.log.warn({ err: e, istasyon: f.istasyon_adi }, 'yazdırma hatası');
        bag.yayin.gonder({ tip: 'yazici_hatasi', istasyon_adi: f.istasyon_adi, mesaj });
      }
    }),
  );
  bag.yayin.gonder({ tip: 'salon' }, { tip: 'adisyon', adisyon_id: sonuc.adisyon_id }, { tip: 'mutfak', istasyon_idleri: [] });
  if (sonuc.diger_adisyon_id) bag.yayin.gonder({ tip: 'adisyon', adisyon_id: sonuc.diger_adisyon_id });
  const { fisler, ...geri } = sonuc;
  return { ...geri, adisyon: await adisyonDetayi(bag.db, sonuc.adisyon_id), yazdirma_hatalari: yazdirmaHatalari };
}

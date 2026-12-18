import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Bagimliliklar } from '../app';
import { baglamGerekli } from '../app';
import { islem } from '../db';
import { acikPaketler, istasyonlar, menuGetir, mutfakDurumuDegistir, mutfakFisleri, salonDurumu } from '../servisler/salon';
import { yetkiGerekli } from '../servisler/oturum';
import { okcCihazlari } from '../servisler/yonetim';
import { idParam, uuid } from './ortak';

export async function salonRotalari(api: FastifyInstance, bag: Bagimliliklar) {
  api.get('/salon', async (req) => {
    baglamGerekli(req);
    return { bolgeler: await salonDurumu(bag.db), paketler: await acikPaketler(bag.db) };
  });

  api.get('/menu', async (req) => {
    baglamGerekli(req);
    return menuGetir(bag.db);
  });

  // Ödeme ekranında seçilecek yazar kasa POS cihazları
  api.get('/okc-cihazlari', async (req) => {
    baglamGerekli(req);
    return okcCihazlari(bag.db);
  });

  api.get('/istasyonlar', async (req) => {
    baglamGerekli(req);
    return istasyonlar(bag.db);
  });

  // Fiş kuyruğu: yazıcısı yanıt vermediği için bekleyen fişler
  api.get('/yazdirma/durum', async (req) => {
    baglamGerekli(req);
    return bag.kuyruk.durum();
  });

  api.post('/yazdirma/dene', async (req) => {
    baglamGerekli(req);
    await bag.kuyruk.isle();
    return bag.kuyruk.durum();
  });

  /** Arızalı yazıcının bekleyen fişlerini iptal eder (ürünler ekrandan/elden hazırlandıysa) */
  api.post('/yazdirma/:id/iptal', async (req) => {
    const b = baglamGerekli(req);
    yetkiGerekli(b, 'vardiya.yonet');
    const { id } = idParam.parse(req.params);
    const adet = await bag.kuyruk.iptalEt(id, b.personel.id);
    return { iptal_edilen: adet };
  });

  api.get('/mutfak/:id', async (req) => {
    yetkiGerekli(baglamGerekli(req), 'mutfak.gor');
    const { id } = idParam.parse(req.params);
    return mutfakFisleri(bag.db, id);
  });

  api.post('/mutfak/durum', async (req) => {
    const b = baglamGerekli(req);
    const g = z
      .object({ satir_idleri: z.array(uuid).min(1), durum: z.enum(['bekliyor', 'hazirlaniyor', 'hazir', 'servis']) })
      .parse(req.body);
    const ist = await islem(bag.db, (c) => mutfakDurumuDegistir(c, b, g.satir_idleri, g.durum));
    bag.yayin.gonder({ tip: 'mutfak', istasyon_idleri: ist }, { tip: 'salon' });
    return { tamam: true };
  });
}

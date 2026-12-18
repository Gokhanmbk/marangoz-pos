import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ROLLER } from '@marangoz/shared';
import type { Bagimliliklar } from '../app';
import { baglamGerekli } from '../app';
import { islem } from '../db';
import { gecersiz } from '../hatalar';
import { yetkiGerekli } from '../servisler/oturum';
import * as Y from '../servisler/yonetim';
import { idParam, uuid } from './ortak';

const urun = z.object({
  kategori_id: uuid,
  ad: z.string().min(1).max(100),
  fiyat: z.number().int().nonnegative(),
  kdv_orani: z.union([z.literal(0), z.literal(1), z.literal(10), z.literal(20)]),
  istasyon_id: uuid.nullable(),
  aktif: z.boolean(),
  sira: z.number().int(),
  secenek_grubu_idleri: z.array(uuid),
});

const masa = z.object({
  bolge_id: uuid,
  ad: z.string().min(1).max(30),
  kapasite: z.number().int().positive().max(50),
  x: z.number().int(),
  y: z.number().int(),
  genislik: z.number().int().positive(),
  yukseklik: z.number().int().positive(),
  sekil: z.enum(['kare', 'yuvarlak']),
});

const okcCihazi = z.object({
  ad: z.string().min(1).max(40),
  banka: z.string().max(40).nullable(),
  sicil_no: z.string().max(40).nullable(),
  ip: z.string().ip({ version: 'v4' }).nullable(),
  port: z.number().int().min(1).max(65535).nullable(),
  surucu: z.enum(['simulator', 'ingenico_gmp3']),
  kdv_departmanlari: z.record(z.string().regex(/^\d+$/), z.number().int().min(1).max(8)),
  aktif: z.boolean(),
  sira: z.number().int(),
});

const personel = z.object({
  ad: z.string().min(1).max(60),
  rol: z.enum(ROLLER),
  aktif: z.boolean(),
  pin: z.string().regex(/^\d{4,6}$/),
  sira: z.number().int(),
});

const istasyon = z.object({
  ad: z.string().min(1).max(40),
  yazici_ip: z.string().ip().nullable(),
  yazici_port: z.number().int().min(1).max(65535),
  yedek_yazici_ip: z.string().ip().nullable(),
  yedek_yazici_port: z.number().int().min(1).max(65535),
  ekran_var: z.boolean(),
  sira: z.number().int(),
});

export async function yonetimRotalari(api: FastifyInstance, bag: Bagimliliklar) {
  const yonetici = (req: Parameters<typeof baglamGerekli>[0]) => {
    const b = baglamGerekli(req);
    yetkiGerekli(b, 'yonetim');
    return b;
  };
  const menuYayini = () => bag.yayin.gonder({ tip: 'menu' });
  const salonYayini = () => bag.yayin.gonder({ tip: 'salon' });

  api.get('/yonetim/urunler', async (req) => {
    yonetici(req);
    return Y.yonetimUrunleri(bag.db);
  });
  api.post('/yonetim/urunler', async (req) => {
    const b = yonetici(req);
    const { secenek_grubu_idleri, ...v } = urun.parse(req.body);
    const id = await islem(bag.db, (c) => Y.urunKaydet(c, b, null, v, secenek_grubu_idleri));
    menuYayini();
    return { id };
  });
  api.patch('/yonetim/urunler/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    const { secenek_grubu_idleri, ...v } = urun.partial().parse(req.body);
    await islem(bag.db, (c) => Y.urunKaydet(c, b, id, v, secenek_grubu_idleri));
    menuYayini();
    return { id };
  });
  api.delete('/yonetim/urunler/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    await islem(bag.db, (c) => Y.urunSil(c, b, id));
    menuYayini();
    return { id };
  });

  api.post('/yonetim/kategoriler', async (req) => {
    const b = yonetici(req);
    const v = z.object({ ad: z.string().min(1).max(40), sira: z.number().int(), renk: z.string().regex(/^#[0-9a-f]{6}$/i) }).parse(req.body);
    const id = await islem(bag.db, (c) => Y.kategoriKaydet(c, b, null, v));
    menuYayini();
    return { id };
  });

  api.get('/yonetim/masalar', async (req) => {
    yonetici(req);
    return (await bag.db.query(`SELECT * FROM masalar WHERE deleted_at IS NULL ORDER BY ad`)).rows;
  });
  api.post('/yonetim/masalar', async (req) => {
    const b = yonetici(req);
    const v = masa.parse(req.body);
    const id = await islem(bag.db, (c) => Y.masaEkle(c, b, v));
    salonYayini();
    return { id };
  });
  api.post('/yonetim/masalar/toplu', async (req) => {
    const b = yonetici(req);
    const v = z
      .object({
        bolge_id: uuid,
        onek: z.string().max(10),
        baslangic: z.number().int().nonnegative().max(9999),
        adet: z.number().int().positive().max(200),
        kapasite: z.number().int().positive().max(50),
        sekil: z.enum(['kare', 'yuvarlak']),
      })
      .parse(req.body);
    const idler = await islem(bag.db, (c) => Y.topluMasaEkle(c, b, v));
    salonYayini();
    return { idler };
  });
  api.patch('/yonetim/masalar/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    const v = masa.partial().parse(req.body);
    await islem(bag.db, (c) => Y.masaKaydet(c, b, id, v));
    salonYayini();
    return { id };
  });
  api.delete('/yonetim/masalar/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    await islem(bag.db, (c) => Y.masaSil(c, b, id));
    salonYayini();
    return { id };
  });

  api.post('/yonetim/bolgeler', async (req) => {
    const b = yonetici(req);
    const v = z.object({ ad: z.string().min(1).max(40), sira: z.number().int() }).parse(req.body);
    const id = await islem(bag.db, (c) => Y.bolgeKaydet(c, b, null, v));
    salonYayini();
    return { id };
  });
  api.patch('/yonetim/bolgeler/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    const v = z.object({ ad: z.string().min(1).max(40), sira: z.number().int() }).partial().parse(req.body);
    await islem(bag.db, (c) => Y.bolgeKaydet(c, b, id, v));
    salonYayini();
    return { id };
  });
  api.delete('/yonetim/bolgeler/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    await islem(bag.db, (c) => Y.bolgeSil(c, b, id));
    salonYayini();
    return { id };
  });

  api.get('/yonetim/personel', async (req) => {
    yonetici(req);
    return Y.personelListesi(bag.db, true);
  });
  api.post('/yonetim/personel', async (req) => {
    const b = yonetici(req);
    const v = personel.parse(req.body);
    return { id: await islem(bag.db, (c) => Y.personelKaydet(c, b, null, v)) };
  });
  api.patch('/yonetim/personel/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    const v = personel.partial().parse(req.body);
    if (id === b.personel.id && (v.aktif === false || (v.rol && v.rol !== 'yonetici'))) {
      throw gecersiz('Kendi yönetici yetkinizi kaldıramazsınız');
    }
    return { id: await islem(bag.db, (c) => Y.personelKaydet(c, b, id, v)) };
  });

  api.patch('/yonetim/istasyonlar/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    const v = istasyon.partial().parse(req.body);
    return { id: await islem(bag.db, (c) => Y.istasyonKaydet(c, b, id, v)) };
  });

  api.get('/yonetim/okc-cihazlari', async (req) => {
    yonetici(req);
    return Y.okcCihazlari(bag.db, true);
  });
  api.post('/yonetim/okc-cihazlari', async (req) => {
    const b = yonetici(req);
    const v = okcCihazi.partial({ kdv_departmanlari: true, sira: true, aktif: true }).parse(req.body);
    return { id: await islem(bag.db, (c) => Y.okcCihaziKaydet(c, b, null, v)) };
  });
  api.patch('/yonetim/okc-cihazlari/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    const v = okcCihazi.partial().parse(req.body);
    return { id: await islem(bag.db, (c) => Y.okcCihaziKaydet(c, b, id, v)) };
  });
  api.delete('/yonetim/okc-cihazlari/:id', async (req) => {
    const b = yonetici(req);
    const { id } = idParam.parse(req.params);
    await islem(bag.db, (c) => Y.okcCihaziSil(c, b, id));
    return { id };
  });
}

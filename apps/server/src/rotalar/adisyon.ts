import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Bagimliliklar } from '../app';
import { baglamGerekli } from '../app';
import * as A from '../servisler/adisyon';
import { adisyonIslemi, idParam, onaySemasi, uuid } from './ortak';

const satirParam = z.object({ id: uuid, satirId: uuid });
const miktar = z.number().int().positive().optional();
const tutar = z.number().int().nonnegative();
const hassas = z.object({ miktar, sebep: z.string().max(200).optional(), onay: onaySemasi });
const satirSecimi = z.array(z.object({ satir_id: uuid, miktar })).min(1);

export async function adisyonRotalari(api: FastifyInstance, bag: Bagimliliklar) {
  api.post('/adisyonlar', async (req) => {
    const g = z
      .object({
        tur: z.enum(['masa', 'paket', 'gel_al']),
        masa_id: uuid.nullish(),
        kisi_sayisi: z.number().int().positive().max(100).nullish(),
        musteri_adi: z.string().max(100).nullish(),
      })
      .parse(req.body);
    return adisyonIslemi(bag, req, (c, b) => A.adisyonAc(c, b, g));
  });

  api.get('/adisyonlar/:id', async (req) => {
    baglamGerekli(req);
    return A.adisyonDetayi(bag.db, idParam.parse(req.params).id);
  });

  api.get('/adisyonlar/:id/olaylar', async (req) => {
    baglamGerekli(req);
    return A.adisyonOlaylari(bag.db, idParam.parse(req.params).id);
  });

  api.post('/adisyonlar/:id/satirlar', async (req) => {
    const { id } = idParam.parse(req.params);
    const g = z
      .object({
        kalemler: z
          .array(
            z.object({
              urun_id: uuid,
              miktar: z.number().int().positive().max(999),
              secenek_idleri: z.array(uuid).optional(),
              not: z.string().max(200).nullish(),
              koltuk_no: z.number().int().positive().max(100).nullish(),
            }),
          )
          .min(1),
        gonder: z.boolean().optional(),
      })
      .parse(req.body);
    return adisyonIslemi(bag, req, async (c, b) => {
      const s = await A.satirEkle(c, b, id, g.kalemler);
      return g.gonder ? A.gonder(c, b, id) : s;
    });
  });

  api.post('/adisyonlar/:id/gonder', async (req) => {
    const { id } = idParam.parse(req.params);
    return adisyonIslemi(bag, req, (c, b) => A.gonder(c, b, id));
  });

  api.post('/adisyonlar/:id/satirlar/:satirId/iptal', async (req) => {
    const p = satirParam.parse(req.params);
    const g = hassas.parse(req.body ?? {});
    return adisyonIslemi(bag, req, (c, b) => A.satirIptal(c, b, p.id, p.satirId, g));
  });

  api.post('/adisyonlar/:id/satirlar/:satirId/ikram', async (req) => {
    const p = satirParam.parse(req.params);
    const g = hassas.parse(req.body ?? {});
    return adisyonIslemi(bag, req, (c, b) => A.ikramYap(c, b, p.id, p.satirId, g));
  });

  api.post('/adisyonlar/:id/indirim', async (req) => {
    const { id } = idParam.parse(req.params);
    const g = z
      .object({
        satir_idleri: z.array(uuid).optional(),
        yuzde: z.number().min(0).max(100).optional(),
        tutar: tutar.optional(),
        sebep: z.string().max(200).optional(),
        onay: onaySemasi,
      })
      .parse(req.body);
    return adisyonIslemi(bag, req, (c, b) => A.indirimUygula(c, b, id, g));
  });

  api.post('/adisyonlar/:id/tasi', async (req) => {
    const { id } = idParam.parse(req.params);
    const g = z.object({ masa_id: uuid }).parse(req.body);
    return adisyonIslemi(bag, req, (c, b) => A.masaTasi(c, b, id, g.masa_id));
  });

  api.post('/adisyonlar/:id/birlestir', async (req) => {
    const { id } = idParam.parse(req.params);
    const g = z.object({ hedef_adisyon_id: uuid }).parse(req.body);
    return adisyonIslemi(bag, req, (c, b) => A.birlestir(c, b, id, g.hedef_adisyon_id));
  });

  api.post('/adisyonlar/:id/aktar', async (req) => {
    const { id } = idParam.parse(req.params);
    const g = z.object({ satirlar: satirSecimi, hedef_masa_id: uuid }).parse(req.body);
    return adisyonIslemi(bag, req, (c, b) => A.urunAktar(c, b, id, g));
  });

  api.post('/adisyonlar/:id/hesap-iste', async (req) => {
    const { id } = idParam.parse(req.params);
    return adisyonIslemi(bag, req, (c, b) => A.hesapIste(c, b, id));
  });

  api.post('/adisyonlar/:id/bilgi', async (req) => {
    const { id } = idParam.parse(req.params);
    const g = z
      .object({ kisi_sayisi: z.number().int().positive().max(100).nullable(), musteri_adi: z.string().max(100).nullish() })
      .parse(req.body);
    return adisyonIslemi(bag, req, (c, b) => A.kisiSayisiDegistir(c, b, id, g.kisi_sayisi, g.musteri_adi));
  });

  api.post('/adisyonlar/:id/odemeler', async (req) => {
    const { id } = idParam.parse(req.params);
    const g = z
      .object({
        yontem: z.enum(['nakit', 'kart', 'yemek_karti', 'havale', 'cari']),
        tutar: z.number().int().positive().optional(),
        satirlar: satirSecimi.optional(),
        alinan: z.number().int().positive().optional(),
        okc_cihaz_id: uuid.nullish(),
      })
      .parse(req.body);
    return adisyonIslemi(bag, req, (c, b) => A.odemeAl(c, b, id, g, bag.okc));
  });

  api.post('/adisyonlar/:id/odemeler/:odemeId/iptal', async (req) => {
    const p = z.object({ id: uuid, odemeId: uuid }).parse(req.params);
    const g = z.object({ sebep: z.string().max(200).optional(), onay: onaySemasi }).parse(req.body ?? {});
    return adisyonIslemi(bag, req, (c, b) => A.odemeIptal(c, b, p.id, p.odemeId, g, bag.okc));
  });

  api.post('/adisyonlar/:id/kapat', async (req) => {
    const { id } = idParam.parse(req.params);
    return adisyonIslemi(bag, req, (c, b) => A.sifirAdisyonuKapat(c, b, id));
  });
}

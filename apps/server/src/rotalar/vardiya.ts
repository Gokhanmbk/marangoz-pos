import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Bagimliliklar } from '../app';
import { baglamGerekli } from '../app';
import { islem } from '../db';
import { yetkiGerekli } from '../servisler/oturum';
import { aktifVardiyaDetayi, kasaHareketiEkle, vardiyaAc, vardiyaKapat, vardiyaRaporu } from '../servisler/vardiya';
import { idParam } from './ortak';

export async function vardiyaRotalari(api: FastifyInstance, bag: Bagimliliklar) {
  api.get('/vardiya/aktif', async (req) => {
    baglamGerekli(req);
    return { vardiya: await aktifVardiyaDetayi(bag.db) };
  });

  api.post('/vardiya/ac', async (req) => {
    const b = baglamGerekli(req);
    const g = z.object({ acilis_nakdi: z.number().int().nonnegative() }).parse(req.body);
    const id = await islem(bag.db, (c) => vardiyaAc(c, b, g.acilis_nakdi));
    bag.yayin.gonder({ tip: 'vardiya' });
    return { id };
  });

  api.post('/vardiya/kapat', async (req) => {
    const b = baglamGerekli(req);
    const g = z.object({ sayilan_nakit: z.number().int().nonnegative(), aciklama: z.string().max(500).optional() }).parse(req.body);
    const sonuc = await islem(bag.db, (c) => vardiyaKapat(c, b, g.sayilan_nakit, g.aciklama));
    bag.yayin.gonder({ tip: 'vardiya' });
    return sonuc;
  });

  api.post('/vardiya/kasa-hareketi', async (req) => {
    const b = baglamGerekli(req);
    const g = z
      .object({
        tur: z.enum(['masraf', 'avans', 'bankaya_yatirma', 'para_girisi']),
        tutar: z.number().int().positive(),
        aciklama: z.string().min(1).max(300),
        belge_no: z.string().max(50).optional(),
      })
      .parse(req.body);
    const id = await islem(bag.db, (c) => kasaHareketiEkle(c, b, g));
    bag.yayin.gonder({ tip: 'vardiya' });
    return { id };
  });

  api.get('/vardiya/:id/rapor', async (req) => {
    yetkiGerekli(baglamGerekli(req), 'rapor.gor');
    return vardiyaRaporu(bag.db, idParam.parse(req.params).id);
  });

  api.get('/vardiyalar', async (req) => {
    yetkiGerekli(baglamGerekli(req), 'rapor.gor');
    return (
      await bag.db.query(
        `SELECT v.id, v.durum, v.acilis_zamani, v.kapanis_zamani, v.acilis_nakdi, p.ad AS acan_adi,
                v.beklenen_nakit, v.sayilan_nakit, v.fark
         FROM vardiyalar v JOIN personel p ON p.id = v.acan_personel_id ORDER BY v.acilis_zamani DESC LIMIT 60`,
      )
    ).rows;
  });
}

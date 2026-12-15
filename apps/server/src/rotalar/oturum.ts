import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Bagimliliklar } from '../app';
import { baglamGerekli, cihazIdOku } from '../app';
import { cikisYap, girisYap } from '../servisler/oturum';
import { personelListesi } from '../servisler/yonetim';
import { uuid } from './ortak';

export async function oturumRotalari(api: FastifyInstance, bag: Bagimliliklar) {
  // Giriş ekranındaki personel düğmeleri için (oturum gerektirmez; PIN özetleri dönmez)
  api.get('/oturum/personeller', async () => personelListesi(bag.db));

  api.post('/oturum/giris', async (req) => {
    const g = z.object({ personel_id: uuid, pin: z.string() }).parse(req.body);
    return girisYap(bag.db, g.personel_id, g.pin, cihazIdOku(req), bag.oturumSuresiSaat);
  });

  api.get('/oturum/ben', async (req) => baglamGerekli(req).personel);

  api.post('/oturum/cikis', async (req) => {
    baglamGerekli(req);
    await cikisYap(bag.db, req.headers.authorization!.slice(7));
    return { tamam: true };
  });
}

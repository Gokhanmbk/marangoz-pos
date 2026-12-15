import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { ZodError, z } from 'zod';
import type { MuhasebeOzeti } from '@marangoz/shared';
import { type Db, islem } from './db';
import { IsHatasi } from './hatalar';
import { type Baglam, yetkiGerekli } from './baglam';
import { bugun, ayAraligi } from './tarih';
import * as kul from './servisler/kullanici';
import * as defter from './servisler/defter';
import * as rapor from './servisler/raporlar';
import * as pos from './servisler/pos';
import { ayarlariOku, ayarlariYaz } from './servisler/ayarlar';
import type { ModelIstemcisi } from './ajan/model';
import * as ajan from './ajan/ajanlar';

export interface UygulamaSecenekleri {
  db: Db;
  /** POS veritabanı (salt okunur) */
  posDb: Db;
  oturumSuresiSaat?: number;
  webKlasoru?: string;
  log?: boolean;
  /** Claude API istemcisi; anahtar yoksa null (ajanlar kapalı) */
  modelIstemcisi?: ModelIstemcisi | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    muhasebeBaglami: Baglam | null;
  }
}

function baglam(req: FastifyRequest): Baglam {
  if (!req.muhasebeBaglami) throw new IsHatasi(401, 'Oturum açılmamış', 'OTURUM_GEREKLI');
  return req.muhasebeBaglami;
}

/** Ajanları yalnızca taslak hazırlayabilen (defter.yaz yetkili) bir kullanıcı başlatabilir */
function ajanBaslatan(req: FastifyRequest) {
  const b = baglam(req);
  yetkiGerekli(b, 'defter.yaz');
  if (b.tur !== 'kullanici') throw new IsHatasi(403, 'Ajanı bir kullanıcı başlatmalı', 'YETKISIZ');
  return b.kullanici;
}

function okuyucu(req: FastifyRequest): Baglam {
  const b = baglam(req);
  yetkiGerekli(b, 'defter.oku');
  return b;
}

const satirSemasi = z.object({
  hesap_kodu: z.string(),
  cari_id: z.string().uuid().nullish(),
  aciklama: z.string().max(500).nullish(),
  borc: z.number().int().nonnegative().default(0),
  alacak: z.number().int().nonnegative().default(0),
});
const fisSemasi = z.object({
  tarih: z.string(),
  aciklama: z.string().max(500),
  belge_turu: z.string().max(100).nullish(),
  belge_no: z.string().max(100).nullish(),
  belge_tarihi: z.string().nullish(),
  satirlar: z.array(satirSemasi),
});
const cariSemasi = z.object({
  tur: z.enum(['tedarikci', 'musteri', 'diger']),
  unvan: z.string().max(300),
  vkn_tckn: z.string().nullish(),
  vergi_dairesi: z.string().nullish(),
  telefon: z.string().nullish(),
  eposta: z.string().nullish(),
  adres: z.string().nullish(),
  iban: z.string().nullish(),
  vade_gun: z.number().int().nonnegative().optional(),
  varsayilan_hesap: z.string().nullish(),
  notu: z.string().nullish(),
  aktif: z.boolean().optional(),
});
const idParam = z.object({ id: z.string().uuid() });
const aralik = z.object({ bas: z.string().optional(), bit: z.string().optional() });

/** Tarih aralığı verilmezse yılbaşından bugüne */
function aralikOku(q: unknown): [string, string] {
  const a = aralik.parse(q);
  const bit = a.bit || bugun();
  return [a.bas || `${bit.slice(0, 4)}-01-01`, bit];
}

export async function uygulamaOlustur(s: UygulamaSecenekleri): Promise<FastifyInstance> {
  const app = Fastify({ logger: s.log ? { level: 'info' } : false });
  const { db, posDb } = s;
  const ortam = { db, posDb, istemci: s.modelIstemcisi ?? null };
  const sure = s.oturumSuresiSaat ?? 12;
  app.decorateRequest('muhasebeBaglami', null);

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    const yetki = req.headers.authorization;
    if (!yetki?.startsWith('Bearer ')) return;
    const kullanici = await kul.oturumBul(db, yetki.slice(7), sure);
    if (kullanici) req.muhasebeBaglami = { tur: 'kullanici', kullanici };
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof IsHatasi) return reply.status(err.durumKodu).send({ hata: err.message, kod: err.kod });
    if (err instanceof ZodError) {
      return reply.status(400).send({ hata: 'Geçersiz istek: ' + err.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; '), kod: 'GECERSIZ' });
    }
    if (err.validation || err.statusCode === 400) return reply.status(400).send({ hata: err.message, kod: 'GECERSIZ' });
    // Veritabanı koruma tetikleyicileri (dengesiz fiş, onaylı fişe dokunma) iş hatası olarak döner
    if (err.code === 'P0001') return reply.status(409).send({ hata: err.message, kod: 'CAKISMA' });
    req.log.error(err);
    return reply.status(500).send({ hata: 'Sunucu hatası' });
  });

  app.get('/api/saglik', async () => ({ durum: 'ok', pos: await pos.posBaglantisiVarMi(posDb), zaman: new Date().toISOString() }));

  await app.register(
    async (api) => {
      // Kurulum ve oturum ----------------------------------------------------
      api.get('/kurulum', async () => ({ gerekli: await kul.kurulumGerekliMi(db) }));
      api.post('/kurulum', async (req) => {
        const g = z.object({ ad: z.string(), kullanici_adi: z.string(), sifre: z.string() }).parse(req.body);
        await islem(db, (c) => kul.ilkKurulum(c, g));
        return kul.girisYap(db, g.kullanici_adi, g.sifre, sure);
      });
      api.post('/oturum/giris', async (req) => {
        const g = z.object({ kullanici_adi: z.string(), sifre: z.string() }).parse(req.body);
        return kul.girisYap(db, g.kullanici_adi, g.sifre, sure);
      });
      api.post('/oturum/cikis', async (req) => {
        const t = req.headers.authorization?.slice(7);
        if (t) await kul.cikisYap(db, t);
        return { ok: true };
      });
      api.get('/oturum/ben', async (req) => {
        const b = baglam(req);
        return b.tur === 'kullanici' ? b.kullanici : null;
      });

      // Özet -----------------------------------------------------------------
      api.get('/ozet', async (req): Promise<MuhasebeOzeti> => {
        okuyucu(req);
        const [bas, bit] = ayAraligi(bugun().slice(0, 7));
        const [onay, gt, kasa, banka, aktarilmamis] = await Promise.all([
          defter.onayBekleyenSayisi(db),
          rapor.gelirTablosu(db, bas, bit),
          rapor.hesapBakiyesi(db, ['100']),
          rapor.hesapBakiyesi(db, ['102', '108']),
          pos.aktarilmamisVardiyalar(posDb, db).then((x) => x.length).catch(() => null),
        ]);
        return { onay_bekleyen: onay, aktarilmamis_vardiya: aktarilmamis, bu_ay: { gelir: gt.gelir_toplami, gider: gt.gider_toplami, kasa, banka } };
      });

      // Hesap planı ----------------------------------------------------------
      api.get('/hesaplar', async (req) => {
        okuyucu(req);
        return defter.hesapListesi(db);
      });
      api.post('/hesaplar', async (req) => {
        const g = z.object({ ust_kod: z.string(), kod: z.string().optional(), ad: z.string() }).parse(req.body);
        return defter.hesapEkle(db, baglam(req), g);
      });
      api.patch('/hesaplar/:kod', async (req) => {
        const { kod } = req.params as { kod: string };
        const g = z.object({ ad: z.string().optional(), aktif: z.boolean().optional() }).parse(req.body);
        await defter.hesapGuncelle(db, baglam(req), kod, g);
        return defter.hesapBul(db, kod);
      });

      // Cariler --------------------------------------------------------------
      api.get('/cariler', async (req) => {
        okuyucu(req);
        const { tur } = z.object({ tur: z.enum(['tedarikci', 'musteri', 'diger']).optional() }).parse(req.query);
        return defter.cariListesi(db, tur);
      });
      api.post('/cariler', async (req) => defter.cariEkle(db, baglam(req), cariSemasi.parse(req.body)));
      api.patch('/cariler/:id', async (req) => {
        const { id } = idParam.parse(req.params);
        await defter.cariGuncelle(db, baglam(req), id, cariSemasi.partial().parse(req.body));
        return defter.cariBul(db, id);
      });
      api.get('/cariler/:id/ekstre', async (req) => {
        okuyucu(req);
        const { id } = idParam.parse(req.params);
        const [bas, bit] = aralikOku(req.query);
        return rapor.cariEkstresi(db, id, bas, bit);
      });

      // Fişler ---------------------------------------------------------------
      api.get('/fisler', async (req) => {
        okuyucu(req);
        const q = z
          .object({
            durum: z.enum(['taslak', 'onayli', 'reddedildi']).optional(),
            kaynak: z.enum(['elle', 'pos', 'ters_kayit', 'ajan']).optional(),
            bas: z.string().optional(),
            bit: z.string().optional(),
            arama: z.string().optional(),
            limit: z.coerce.number().int().optional(),
            sayfa: z.coerce.number().int().optional(),
          })
          .parse(req.query);
        return defter.fisListesi(db, { ...q, baslangic: q.bas, bitis: q.bit });
      });
      api.get('/fisler/:id', async (req) => {
        okuyucu(req);
        return defter.fisDetayi(db, idParam.parse(req.params).id);
      });
      api.get('/fisler/:id/gecmis', async (req) => {
        okuyucu(req);
        const { id } = idParam.parse(req.params);
        return (
          await db.query(
            `SELECT g.islem, g.ayrinti, g.aktor_turu, k.ad AS kullanici_adi, g.zaman FROM denetim_gunlugu g
             LEFT JOIN kullanicilar k ON k.id = g.kullanici_id WHERE g.tablo = 'fisler' AND g.kayit_id = $1 ORDER BY g.zaman`,
            [id],
          )
        ).rows;
      });
      api.post('/fisler', async (req) => {
        const b = baglam(req);
        const g = fisSemasi.parse(req.body);
        const id = await islem(db, (c) => defter.fisOlustur(c, b, g));
        return defter.fisDetayi(db, id);
      });
      api.put('/fisler/:id', async (req) => {
        const b = baglam(req);
        const { id } = idParam.parse(req.params);
        const g = fisSemasi.parse(req.body);
        await islem(db, (c) => defter.fisGuncelle(c, b, id, g));
        return defter.fisDetayi(db, id);
      });
      api.post('/fisler/:id/onayla', async (req) => {
        const b = baglam(req);
        const { id } = idParam.parse(req.params);
        await islem(db, (c) => defter.fisOnayla(c, b, id));
        return defter.fisDetayi(db, id);
      });
      api.post('/fisler/toplu-onay', async (req) => {
        const b = baglam(req);
        const { idler } = z.object({ idler: z.array(z.string().uuid()).min(1).max(200) }).parse(req.body);
        const sonuc: Array<{ id: string; yevmiye_no?: number; hata?: string }> = [];
        for (const id of idler) {
          try {
            sonuc.push({ id, yevmiye_no: await islem(db, (c) => defter.fisOnayla(c, b, id)) });
          } catch (e: any) {
            if (e instanceof IsHatasi && e.durumKodu === 403) throw e;
            sonuc.push({ id, hata: e.message });
          }
        }
        return sonuc;
      });
      api.post('/fisler/:id/reddet', async (req) => {
        const b = baglam(req);
        const { id } = idParam.parse(req.params);
        const { sebep } = z.object({ sebep: z.string() }).parse(req.body);
        await islem(db, (c) => defter.fisReddet(c, b, id, sebep));
        return defter.fisDetayi(db, id);
      });
      api.post('/fisler/:id/ters-kayit', async (req) => {
        const b = baglam(req);
        const { id } = idParam.parse(req.params);
        const g = z.object({ tarih: z.string().optional(), aciklama: z.string().optional() }).parse(req.body ?? {});
        const yeni = await islem(db, (c) => defter.tersKayitHazirla(c, b, id, g));
        return defter.fisDetayi(db, yeni);
      });

      // Raporlar -------------------------------------------------------------
      api.get('/raporlar/mizan', async (req) => {
        okuyucu(req);
        return rapor.mizan(db, ...aralikOku(req.query));
      });
      api.get('/raporlar/ekstre', async (req) => {
        okuyucu(req);
        const { kod } = z.object({ kod: z.string() }).passthrough().parse(req.query);
        return rapor.hesapEkstresi(db, kod, ...aralikOku(req.query));
      });
      api.get('/raporlar/gelir-tablosu', async (req) => {
        okuyucu(req);
        return rapor.gelirTablosu(db, ...aralikOku(req.query));
      });
      api.get('/raporlar/kdv', async (req) => {
        okuyucu(req);
        const { donem } = z.object({ donem: z.string().optional() }).parse(req.query);
        return rapor.kdvOzeti(db, donem || bugun().slice(0, 7));
      });

      // POS aktarımı -----------------------------------------------------------
      api.get('/pos/vardiyalar', async (req) => {
        okuyucu(req);
        return pos.posVardiyalari(posDb, db);
      });
      api.post('/pos/vardiyalar/:id/aktar', async (req) => pos.vardiyaAktar(posDb, db, baglam(req), idParam.parse(req.params).id));
      api.post('/pos/aktar', async (req) => pos.tumunuAktar(posDb, db, baglam(req)));

      // Belgeler ve Claude ajanları ------------------------------------------
      api.post('/belgeler', { bodyLimit: 15 * 1024 * 1024 }, async (req) => {
        const k = ajanBaslatan(req);
        const g = z.object({ ad: z.string().min(1), mime: z.string(), veri_base64: z.string().min(1) }).parse(req.body);
        return ajan.belgeKaydet(db, k, { ad: g.ad, mime: g.mime, veri: Buffer.from(g.veri_base64, 'base64') });
      });
      api.get('/belgeler/:id/icerik', async (req, reply) => {
        okuyucu(req);
        const b = await ajan.belgeIcerigi(db, idParam.parse(req.params).id);
        return reply
          .header('Content-Type', b.mime)
          .header('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(b.ad)}`)
          .header('X-Content-Type-Options', 'nosniff')
          .header('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
          .send(b.icerik);
      });
      api.get('/ajan/durum', async (req) => {
        okuyucu(req);
        return ajan.ajanDurumu(db, ortam.istemci);
      });
      api.get('/ajan/calismalar', async (req) => {
        okuyucu(req);
        const q = z
          .object({ ajan: z.enum(['belge', 'denetim', 'danisman']).optional(), vardiya_id: z.string().optional(), belge_id: z.string().uuid().optional(), limit: z.coerce.number().int().optional() })
          .parse(req.query);
        return ajan.calismalar(db, q);
      });
      api.get('/ajan/calismalar/:id', async (req) => {
        okuyucu(req);
        return ajan.calisma(db, idParam.parse(req.params).id);
      });
      api.post('/ajan/belge/:id', async (req) => {
        const k = ajanBaslatan(req);
        const { not } = z.object({ not: z.string().max(1000).nullish() }).parse(req.body ?? {});
        return ajan.belgeOku(ortam, k, idParam.parse(req.params).id, not);
      });
      api.post('/ajan/denetim/:id', async (req) => {
        const k = ajanBaslatan(req);
        return ajan.kasaDenetle(ortam, k, idParam.parse(req.params).id);
      });
      api.post('/ajan/sohbet', async (req) => {
        // Sohbeti salt okuma yetkili mali müşavir de kullanabilir; taslak hazırlatamaz
        const b = okuyucu(req);
        if (b.tur !== 'kullanici') throw new IsHatasi(403, 'Ajanı bir kullanıcı başlatmalı', 'YETKISIZ');
        const k = b.kullanici;
        const g = z.object({ soru: z.string().min(1).max(4000), sohbet_id: z.string().uuid().nullish() }).parse(req.body);
        return ajan.danismanaSor(ortam, k, g.soru, g.sohbet_id);
      });

      // Ayarlar ve kullanıcılar ----------------------------------------------
      api.get('/ayarlar', async (req) => {
        okuyucu(req);
        return ayarlariOku(db);
      });
      api.patch('/ayarlar', async (req) => {
        await islem(db, (c) => ayarlariYaz(c, baglam(req), (req.body ?? {}) as any));
        return ayarlariOku(db);
      });
      api.get('/kullanicilar', async (req) => {
        yetkiGerekli(baglam(req), 'kullanici.yonet');
        return kul.kullanicilar(db);
      });
      api.post('/kullanicilar', async (req) => {
        const g = z
          .object({ ad: z.string(), kullanici_adi: z.string(), sifre: z.string(), rol: z.enum(['yonetici', 'muhasebeci', 'musavir']) })
          .parse(req.body);
        return kul.kullaniciOlustur(db, baglam(req), g);
      });
      api.patch('/kullanicilar/:id', async (req) => {
        const { id } = idParam.parse(req.params);
        const g = z
          .object({ ad: z.string().optional(), rol: z.enum(['yonetici', 'muhasebeci', 'musavir']).optional(), aktif: z.boolean().optional(), sifre: z.string().optional() })
          .parse(req.body);
        await islem(db, (c) => kul.kullaniciGuncelle(c, baglam(req), id, g));
        return { ok: true };
      });
    },
    { prefix: '/api' },
  );

  if (s.webKlasoru) {
    await app.register(fastifyStatic, { root: s.webKlasoru });
    app.setNotFoundHandler((req, reply) => {
      const yol = req.url.split('?')[0];
      if (yol.startsWith('/api/') || yol.startsWith('/assets/') || /\.[a-z0-9]+$/i.test(yol)) {
        return reply.status(404).send({ hata: 'Bulunamadı', kod: 'BULUNAMADI' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}

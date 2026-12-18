import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import type { ApiHatasi } from '@marangoz/shared';
import type { Db } from './db';
import { IsHatasi } from './hatalar';
import { Yayin } from './yayin';
import { AgYazicisi, type Yazici } from './yazici';
import { YazdirmaKuyrugu } from './yazdirmaKuyrugu';
import { OkcYoneticisi } from './okc';
import type { Baglam } from './baglam';
import { oturumBul } from './servisler/oturum';
import { oturumRotalari } from './rotalar/oturum';
import { adisyonRotalari } from './rotalar/adisyon';
import { salonRotalari } from './rotalar/salon';
import { vardiyaRotalari } from './rotalar/vardiya';
import { yonetimRotalari } from './rotalar/yonetim';

export interface UygulamaSecenekleri {
  db: Db;
  yazici?: Yazici;
  oturumSuresiSaat?: number;
  webKlasoru?: string;
  log?: boolean;
  /** Bekleyen fişlerin yeniden deneme aralığı */
  kuyrukAraligiMs?: number;
  /** Tabletlere "buradayım" sinyali aralığı */
  nabizAraligiMs?: number;
  /** Yazar kasa POS sürücüleri (testlerde simülatör yerleştirmek için) */
  okc?: OkcYoneticisi;
}

export interface Bagimliliklar {
  db: Db;
  yayin: Yayin;
  yazici: Yazici;
  kuyruk: YazdirmaKuyrugu;
  okc: OkcYoneticisi;
  oturumSuresiSaat: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    baglam: Baglam | null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function cihazIdOku(req: FastifyRequest): string | null {
  const h = req.headers['x-cihaz-id'];
  return typeof h === 'string' && UUID.test(h) ? h : null;
}

export function baglamGerekli(req: FastifyRequest): Baglam {
  if (!req.baglam) throw new IsHatasi(401, 'Oturum açılmamış', 'OTURUM_GEREKLI');
  return req.baglam;
}

export async function uygulamaOlustur(s: UygulamaSecenekleri): Promise<FastifyInstance> {
  const app = Fastify({ logger: s.log ? { level: 'info' } : false, trustProxy: false });
  const yayin = new Yayin();
  const yazici = s.yazici ?? new AgYazicisi();
  const kuyruk = new YazdirmaKuyrugu(s.db, yazici, yayin, (e) => app.log.error({ err: e }, 'fiş kuyruğu hatası'));
  const okc = s.okc ?? new OkcYoneticisi(s.db);
  const bag: Bagimliliklar = { db: s.db, yayin, yazici, kuyruk, okc, oturumSuresiSaat: s.oturumSuresiSaat ?? 16 };
  app.addHook('onReady', async () => kuyruk.baslat(s.kuyrukAraligiMs ?? 5000));
  const nabiz = setInterval(() => yayin.gonder({ tip: 'nabiz' }), s.nabizAraligiMs ?? 10_000);
  app.addHook('onClose', async () => {
    clearInterval(nabiz);
    await kuyruk.durdur();
  });
  app.decorate('bag', bag);
  app.decorateRequest('baglam', null);

  const sonGorulme = new Map<string, number>();
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    const yetki = req.headers.authorization;
    if (!yetki?.startsWith('Bearer ')) return;
    const personel = await oturumBul(s.db, yetki.slice(7));
    if (!personel) return;
    const cihazId = cihazIdOku(req);
    req.baglam = { personel, cihazId };
    if (cihazId && (sonGorulme.get(cihazId) ?? 0) < Date.now() - 60_000) {
      sonGorulme.set(cihazId, Date.now());
      await s.db.query(
        `INSERT INTO cihazlar (id, ip) VALUES ($1, $2)
         ON CONFLICT (id) DO UPDATE SET son_gorulme = now(), ip = EXCLUDED.ip`,
        [cihazId, req.ip],
      );
    }
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof IsHatasi) {
      const govde: ApiHatasi = { hata: err.message, kod: err.kod, yetki: err.yetki };
      return reply.status(err.durumKodu).send(govde);
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({ hata: 'Geçersiz istek: ' + err.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; '), kod: 'GECERSIZ' });
    }
    if ((err as any).validation || (err as any).statusCode === 400) {
      return reply.status(400).send({ hata: err.message, kod: 'GECERSIZ' });
    }
    req.log.error(err);
    return reply.status(500).send({ hata: 'Sunucu hatası' });
  });

  await app.register(websocket);
  app.get('/ws', { websocket: true }, async (soket, req) => {
    const token = (req.query as Record<string, string>).token;
    const personel = token ? await oturumBul(s.db, token) : null;
    if (!personel) {
      soket.close(4001, 'oturum gerekli');
      return;
    }
    const birak = bag.yayin.abone((o) => soket.send(JSON.stringify(o)));
    soket.on('close', birak);
    soket.on('error', birak);
  });

  app.get('/api/saglik', async () => ({ durum: 'ok', zaman: new Date().toISOString() }));

  await app.register(async (api) => {
    await oturumRotalari(api, bag);
    await salonRotalari(api, bag);
    await adisyonRotalari(api, bag);
    await vardiyaRotalari(api, bag);
    await yonetimRotalari(api, bag);
  }, { prefix: '/api' });

  if (s.webKlasoru) {
    // Dosyalar istek anında diskten okunur; yeni derleme sunucuyu yeniden başlatmadan yayınlanır
    await app.register(fastifyStatic, { root: s.webKlasoru });
    // Tek sayfa uygulama: bilinmeyen sayfa yolları index.html'e düşer, eksik dosyalar 404 döner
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

declare module 'fastify' {
  interface FastifyInstance {
    bag: Bagimliliklar;
  }
}

import type { FastifyInstance } from 'fastify';
import { havuzOlustur, type Db } from '../src/db';
import { gocleriCalistir } from '../src/migrate';
import { ornekVeriEkle, type OrnekVeri } from '../src/seed';
import { uygulamaOlustur } from '../src/app';
import { BellekYazicisi } from '../src/yazici';
import { OkcYoneticisi } from '../src/okc';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://marangoz:marangoz@localhost:5432/marangoz_test';

export interface Ortam {
  db: Db;
  app: FastifyInstance;
  veri: OrnekVeri;
  yazici: BellekYazicisi;
  okc: OkcYoneticisi;
  giris: (kim: keyof OrnekVeri['personel']) => Promise<Istemci>;
}

export interface Istemci {
  get: (url: string) => Promise<any>;
  post: (url: string, body?: unknown, basliklar?: Record<string, string>) => Promise<any>;
  patch: (url: string, body?: unknown) => Promise<any>;
  /** Hata beklenen istekler için: { durum, govde } */
  dene: (
    yontem: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    body?: unknown,
    basliklar?: Record<string, string>,
  ) => Promise<{ durum: number; govde: any }>;
}

export async function ortamKur(): Promise<Ortam> {
  const db = havuzOlustur(TEST_DB);
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await gocleriCalistir(db);
  const veri = await ornekVeriEkle(db);
  // Testte her istasyonun bir yazıcısı var: 10.0.0.1, 10.0.0.2 ...
  await db.query(`UPDATE istasyonlar SET yazici_ip = '10.0.0.' || (sira + 1)`);
  const yazici = new BellekYazicisi();
  const okc = new OkcYoneticisi(db);
  const app = await uygulamaOlustur({ db, yazici, okc, kuyrukAraligiMs: 60_000 });
  const cihazId = '0193a000-0000-7000-8000-000000000001';

  const giris = async (kim: keyof OrnekVeri['personel']): Promise<Istemci> => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/oturum/giris',
      payload: { personel_id: veri.personel[kim].id, pin: veri.personel[kim].pin },
    });
    if (r.statusCode !== 200) throw new Error(`giriş başarısız: ${r.body}`);
    const token = r.json().token;
    const dene: Istemci['dene'] = async (method, url, body, basliklar) => {
      const x = await app.inject({
        method,
        url,
        payload: body as any,
        headers: { authorization: `Bearer ${token}`, 'x-cihaz-id': cihazId, ...basliklar },
      });
      return { durum: x.statusCode, govde: x.body ? x.json() : null };
    };
    const kesin = async (method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, basliklar?: Record<string, string>) => {
      const x = await dene(method, url, body, basliklar);
      if (x.durum !== 200) throw new Error(`${method} ${url} -> ${x.durum}: ${JSON.stringify(x.govde)}`);
      return x.govde;
    };
    return {
      get: (u) => kesin('GET', u),
      post: (u, b, h) => kesin('POST', u, b ?? {}, h),
      patch: (u, b) => kesin('PATCH', u, b ?? {}),
      dene,
    };
  };

  return { db, app, veri, yazici, okc, giris };
}

export async function ortamKapat(o: Ortam) {
  await o.app.close();
  await o.db.end();
}

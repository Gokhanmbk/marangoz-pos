import type { FastifyInstance } from 'fastify';
import { havuzOlustur, type Db } from '../src/db';
import { gocleriCalistir } from '../src/migrate';
import { uygulamaOlustur } from '../src/app';
import type { ModelIstemcisi } from '../src/ajan/model';

export const TEST_DB = process.env.MUHASEBE_TEST_DATABASE_URL ?? 'postgres://marangoz:marangoz@localhost:5432/marangoz_muhasebe_test';

export interface Istemci {
  get: (url: string) => Promise<any>;
  post: (url: string, body?: unknown) => Promise<any>;
  put: (url: string, body?: unknown) => Promise<any>;
  patch: (url: string, body?: unknown) => Promise<any>;
  dene: (yontem: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, body?: unknown) => Promise<{ durum: number; govde: any }>;
}

export interface MuhasebeOrtami {
  db: Db;
  app: FastifyInstance;
  /** İlk kurulumla oluşturulan yönetici */
  yonetici: Istemci;
  istemci: (token: string) => Istemci;
  giris: (kullanici_adi: string, sifre: string) => Promise<Istemci>;
}

/** Boş bir muhasebe veritabanı kurar. posDb verilmezse POS'a ulaşılamayan bir adres kullanılır. */
export async function muhasebeKur(posDb?: Db, modelIstemcisi?: ModelIstemcisi | null): Promise<MuhasebeOrtami> {
  const db = havuzOlustur(TEST_DB);
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await gocleriCalistir(db);
  const pos = posDb ?? havuzOlustur('postgres://yok:yok@127.0.0.1:1/yok', 1);
  pos.on('error', () => {});
  const app = await uygulamaOlustur({ db, posDb: pos, modelIstemcisi });

  const istemci = (token: string): Istemci => {
    const dene: Istemci['dene'] = async (method, url, body) => {
      const x = await app.inject({ method, url, payload: body as any, headers: { authorization: `Bearer ${token}` } });
      return { durum: x.statusCode, govde: x.body ? x.json() : null };
    };
    const kesin = async (m: 'GET' | 'POST' | 'PUT' | 'PATCH', u: string, b?: unknown) => {
      const x = await dene(m, u, b);
      if (x.durum !== 200) throw new Error(`${m} ${u} -> ${x.durum}: ${JSON.stringify(x.govde)}`);
      return x.govde;
    };
    return { get: (u) => kesin('GET', u), post: (u, b) => kesin('POST', u, b ?? {}), put: (u, b) => kesin('PUT', u, b), patch: (u, b) => kesin('PATCH', u, b), dene };
  };
  const kurulum = await app.inject({ method: 'POST', url: '/api/kurulum', payload: { ad: 'Gökhan', kullanici_adi: 'gokhan', sifre: 'cokgizli123' } });
  if (kurulum.statusCode !== 200) throw new Error(kurulum.body);
  const giris = async (kullanici_adi: string, sifre: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/oturum/giris', payload: { kullanici_adi, sifre } });
    if (r.statusCode !== 200) throw new Error(r.body);
    return istemci(r.json().token);
  };
  return { db, app, yonetici: istemci(kurulum.json().token), istemci, giris };
}

export async function muhasebeKapat(o: MuhasebeOrtami) {
  await o.app.close();
  await o.db.end();
}

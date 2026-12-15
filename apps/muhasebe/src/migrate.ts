import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Db } from './db';
import { hesapPlaniniYukle } from './hesap-plani';

function gocKlasoru(): string {
  const burasi = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(burasi, '..', 'migrations');
}

/** Şema göçlerini uygular ve standart hesap planındaki eksik hesapları ekler. */
export async function gocleriCalistir(db: Db, log: (m: string) => void = () => {}): Promise<void> {
  await db.query(`CREATE TABLE IF NOT EXISTS _gocler (ad text PRIMARY KEY, zaman timestamptz NOT NULL DEFAULT now())`);
  const dosyalar = (await readdir(gocKlasoru())).filter((d) => d.endsWith('.sql')).sort();
  const yapilan = new Set((await db.query('SELECT ad FROM _gocler')).rows.map((r) => r.ad));
  for (const dosya of dosyalar) {
    if (yapilan.has(dosya)) continue;
    const sql = await readFile(path.join(gocKlasoru(), dosya), 'utf8');
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await c.query(sql);
      await c.query('INSERT INTO _gocler (ad) VALUES ($1)', [dosya]);
      await c.query('COMMIT');
      log(`Göç uygulandı: ${dosya}`);
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
  const eklenen = await hesapPlaniniYukle(db);
  if (eklenen > 0) log(`Hesap planına ${eklenen} hesap eklendi`);
}

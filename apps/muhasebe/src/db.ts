import pg from 'pg';
import { v7 as uuidv7 } from 'uuid';

pg.types.setTypeParser(20, (v) => Number(v)); // bigint
pg.types.setTypeParser(1082, (v) => v); // date: "YYYY-MM-DD" olarak kalsın, saat dilimi kaymasın

export type Db = pg.Pool;
export type Baglanti = pg.PoolClient | pg.Pool;

export function havuzOlustur(url: string, max = 10): Db {
  return new pg.Pool({ connectionString: url, max });
}

export const yeniId = (): string => uuidv7();

export async function islem<T>(db: Db, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const sonuc = await fn(c);
    await c.query('COMMIT');
    return sonuc;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function tekSatir<T = any>(c: Baglanti, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await c.query(sql, params);
  return (r.rows[0] as T) ?? null;
}

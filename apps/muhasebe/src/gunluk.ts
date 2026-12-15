import type { Baglanti } from './db';
import { yeniId } from './db';
import type { Baglam } from './baglam';

export async function gunlugeYaz(c: Baglanti, b: Baglam, tablo: string, kayitId: string | null, islem: string, ayrinti?: unknown) {
  await c.query(
    `INSERT INTO denetim_gunlugu (id, tablo, kayit_id, islem, ayrinti, aktor_turu, kullanici_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [yeniId(), tablo, kayitId, islem, ayrinti === undefined ? null : JSON.stringify(ayrinti), b.tur, b.tur === 'kullanici' ? b.kullanici.id : null],
  );
}

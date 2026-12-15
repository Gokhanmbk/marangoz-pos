import type { Baglanti } from './db';
import { yeniId } from './db';
import type { Baglam } from './baglam';

export interface OlayGirdisi {
  adisyon_id: string;
  olay_tipi: string;
  onceki?: unknown;
  sonraki?: unknown;
  sebep?: string | null;
  onaylayan_id?: string | null;
}

/** Adisyon üzerindeki her işlemi değiştirilemez olay günlüğüne yazar. */
export async function olayYaz(c: Baglanti, b: Baglam, o: OlayGirdisi): Promise<void> {
  await c.query(
    `INSERT INTO siparis_olaylari (id, adisyon_id, olay_tipi, onceki, sonraki, sebep, personel_id, onaylayan_id, cihaz_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      yeniId(),
      o.adisyon_id,
      o.olay_tipi,
      o.onceki === undefined ? null : JSON.stringify(o.onceki),
      o.sonraki === undefined ? null : JSON.stringify(o.sonraki),
      o.sebep ?? null,
      b.personel.id,
      o.onaylayan_id ?? null,
      b.cihazId,
    ],
  );
}

/** Adisyon dışı kayıt değişikliklerini (menü, personel, vardiya vb.) denetim günlüğüne yazar. */
export async function denetimYaz(
  c: Baglanti,
  b: Baglam | null,
  tablo: string,
  kayitId: string | null,
  islem: string,
  eski: unknown,
  yeni: unknown,
): Promise<void> {
  await c.query(
    `INSERT INTO denetim_gunlugu (id, tablo, kayit_id, islem, eski, yeni, aktor_turu, personel_id, cihaz_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      yeniId(),
      tablo,
      kayitId,
      islem,
      eski == null ? null : JSON.stringify(eski),
      yeni == null ? null : JSON.stringify(yeni),
      b ? 'personel' : 'sistem',
      b?.personel.id ?? null,
      b?.cihazId ?? null,
    ],
  );
}

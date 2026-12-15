import { ROL_YETKILERI, ONAYLA_YAPILABILIR, type Personel, type Rol, type Yetki } from '@marangoz/shared';
import type { Baglanti, Db } from '../db';
import { yeniId, tekSatir } from '../db';
import { pinDogrula, pinGecerliMi, tokenOzeti, yeniToken } from '../guvenlik';
import { IsHatasi } from '../hatalar';
import type { Baglam } from '../baglam';

const personelOlustur = (r: { id: string; ad: string; rol: Rol }): Personel => ({
  id: r.id,
  ad: r.ad,
  rol: r.rol,
  yetkiler: [...ROL_YETKILERI[r.rol]],
});

// Kaba kuvvete karşı: 5 hatalı PIN denemesinden sonra 1 dakika kilit
const hataliDenemeler = new Map<string, { adet: number; kilitBitis: number }>();
const AZAMI_DENEME = 5;
const KILIT_MS = 60_000;

function kilitKontrol(anahtar: string) {
  const d = hataliDenemeler.get(anahtar);
  if (d && d.kilitBitis > Date.now()) {
    throw new IsHatasi(429, 'Çok fazla hatalı deneme. Bir dakika sonra tekrar deneyin.');
  }
}

function hataliKaydet(anahtar: string) {
  const d = hataliDenemeler.get(anahtar) ?? { adet: 0, kilitBitis: 0 };
  d.adet += 1;
  if (d.adet >= AZAMI_DENEME) {
    d.adet = 0;
    d.kilitBitis = Date.now() + KILIT_MS;
  }
  hataliDenemeler.set(anahtar, d);
}

export async function girisYap(
  db: Db,
  personelId: string,
  pin: unknown,
  cihazId: string | null,
  sureSaat: number,
): Promise<{ token: string; personel: Personel }> {
  kilitKontrol(personelId);
  const r = await tekSatir(db, `SELECT id, ad, rol, pin_ozeti FROM personel WHERE id = $1 AND aktif AND deleted_at IS NULL`, [
    personelId,
  ]);
  if (!r || !pinGecerliMi(pin) || !(await pinDogrula(pin, r.pin_ozeti))) {
    hataliKaydet(personelId);
    throw new IsHatasi(401, 'PIN hatalı', 'OTURUM_GEREKLI');
  }
  hataliDenemeler.delete(personelId);
  const token = yeniToken();
  await db.query(
    `INSERT INTO oturumlar (id, personel_id, token_ozeti, cihaz_id, son_kullanim)
     VALUES ($1,$2,$3,$4, now() + make_interval(hours => $5))`,
    [yeniId(), r.id, tokenOzeti(token), cihazId, sureSaat],
  );
  return { token, personel: personelOlustur(r) };
}

export async function oturumBul(db: Db, token: string): Promise<Personel | null> {
  const r = await tekSatir(
    db,
    `SELECT p.id, p.ad, p.rol FROM oturumlar o JOIN personel p ON p.id = o.personel_id
     WHERE o.token_ozeti = $1 AND o.kapandi_at IS NULL AND o.son_kullanim > now() AND p.aktif AND p.deleted_at IS NULL`,
    [tokenOzeti(token)],
  );
  return r ? personelOlustur(r) : null;
}

export async function cikisYap(db: Db, token: string): Promise<void> {
  await db.query(`UPDATE oturumlar SET kapandi_at = now() WHERE token_ozeti = $1`, [tokenOzeti(token)]);
}

export function yetkiGerekli(b: Baglam, yetki: Yetki): void {
  if (!b.personel.yetkiler.includes(yetki)) {
    throw new IsHatasi(403, 'Bu işlem için yetkiniz yok', 'YETKISIZ', yetki);
  }
}

export interface OnayGirdisi {
  pin?: string;
}

/**
 * Hassas işlemler için yetki kontrolü. Personelin yetkisi varsa null döner.
 * Yoksa yetkili bir personelin PIN'i ile onay istenir; onaylayanın kimliği döner.
 */
export async function yetkiVeyaOnay(
  c: Baglanti,
  b: Baglam,
  yetki: Yetki,
  onay: OnayGirdisi | undefined,
): Promise<string | null> {
  if (b.personel.yetkiler.includes(yetki)) return null;
  if (!ONAYLA_YAPILABILIR.includes(yetki)) {
    throw new IsHatasi(403, 'Bu işlem için yetkiniz yok', 'YETKISIZ', yetki);
  }
  if (!onay?.pin) {
    throw new IsHatasi(403, 'Bu işlem yönetici onayı gerektiriyor', 'ONAY_GEREKLI', yetki);
  }
  const anahtar = `onay:${b.cihazId ?? b.personel.id}`;
  kilitKontrol(anahtar);
  const yetkiliRoller = (Object.keys(ROL_YETKILERI) as Rol[]).filter((r) => ROL_YETKILERI[r].includes(yetki));
  const adaylar = await c.query(
    `SELECT id, pin_ozeti FROM personel WHERE aktif AND deleted_at IS NULL AND rol = ANY($1)`,
    [yetkiliRoller],
  );
  if (pinGecerliMi(onay.pin)) {
    for (const a of adaylar.rows) {
      if (await pinDogrula(onay.pin, a.pin_ozeti)) {
        hataliDenemeler.delete(anahtar);
        return a.id;
      }
    }
  }
  hataliKaydet(anahtar);
  throw new IsHatasi(403, 'Onay PIN\'i hatalı', 'ONAY_GEREKLI', yetki);
}

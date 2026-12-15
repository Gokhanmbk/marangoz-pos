import type pg from 'pg';
import type { MuhasebeKullanici, MuhasebeRolu } from '@marangoz/shared';
import { type Baglanti, type Db, tekSatir, yeniId } from '../db';
import { sifreDogrula, sifreOzetle, tokenOzeti, yeniToken } from '../guvenlik';
import { cakisma, gecersiz, IsHatasi, bulunamadi } from '../hatalar';
import { type Baglam, yetkiGerekli } from '../baglam';
import { gunlugeYaz } from '../gunluk';

const ROLLER: MuhasebeRolu[] = ['yonetici', 'muhasebeci', 'musavir'];
const KULLANICI_SQL = `SELECT id, ad, kullanici_adi, rol, aktif FROM kullanicilar`;

function sifreKontrol(sifre: unknown): asserts sifre is string {
  if (typeof sifre !== 'string' || sifre.length < 8) throw gecersiz('Şifre en az 8 karakter olmalı');
}

function kullaniciAdiKontrol(ad: unknown): asserts ad is string {
  if (typeof ad !== 'string' || !/^[a-z0-9._-]{3,32}$/.test(ad)) {
    throw gecersiz('Kullanıcı adı 3-32 karakter olmalı; küçük harf, rakam, nokta, tire içerebilir');
  }
}

export async function kurulumGerekliMi(db: Baglanti): Promise<boolean> {
  const r = await tekSatir(db, `SELECT COUNT(*)::int AS n FROM kullanicilar`);
  return r.n === 0;
}

/** İlk yönetici hesabı: yalnızca hiç kullanıcı yokken çalışır. */
export async function ilkKurulum(c: pg.PoolClient, g: { ad: string; kullanici_adi: string; sifre: string }) {
  await c.query('LOCK TABLE kullanicilar IN EXCLUSIVE MODE');
  if (!(await kurulumGerekliMi(c))) throw cakisma('Kurulum zaten yapılmış');
  return kullaniciOlustur(c, { tur: 'sistem' }, { ...g, rol: 'yonetici' });
}

export async function kullaniciOlustur(
  c: Baglanti,
  b: Baglam,
  g: { ad: string; kullanici_adi: string; sifre: string; rol: MuhasebeRolu },
): Promise<MuhasebeKullanici> {
  yetkiGerekli(b, 'kullanici.yonet');
  if (!g.ad?.trim()) throw gecersiz('Ad girilmeli');
  const kullaniciAdi = g.kullanici_adi?.trim().toLowerCase();
  kullaniciAdiKontrol(kullaniciAdi);
  sifreKontrol(g.sifre);
  if (!ROLLER.includes(g.rol)) throw gecersiz('Geçersiz rol');
  if (await tekSatir(c, `SELECT 1 FROM kullanicilar WHERE kullanici_adi = $1`, [kullaniciAdi])) {
    throw cakisma('Bu kullanıcı adı kullanılıyor');
  }
  const id = yeniId();
  await c.query(`INSERT INTO kullanicilar (id, ad, kullanici_adi, sifre_ozeti, rol) VALUES ($1,$2,$3,$4,$5)`, [
    id,
    g.ad.trim(),
    kullaniciAdi,
    await sifreOzetle(g.sifre),
    g.rol,
  ]);
  await gunlugeYaz(c, b, 'kullanicilar', id, 'eklendi', { kullanici_adi: kullaniciAdi, rol: g.rol });
  return (await tekSatir(c, `${KULLANICI_SQL} WHERE id = $1`, [id]))!;
}

export async function kullaniciGuncelle(
  c: Baglanti,
  b: Baglam,
  id: string,
  g: { ad?: string; rol?: MuhasebeRolu; aktif?: boolean; sifre?: string },
) {
  yetkiGerekli(b, 'kullanici.yonet');
  const k = await tekSatir(c, `${KULLANICI_SQL} WHERE id = $1`, [id]);
  if (!k) throw bulunamadi('Kullanıcı bulunamadı');
  if (g.rol && !ROLLER.includes(g.rol)) throw gecersiz('Geçersiz rol');
  if (g.sifre !== undefined) sifreKontrol(g.sifre);
  // Son aktif yöneticiyi kilitlemeyi önle
  if (k.rol === 'yonetici' && ((g.rol && g.rol !== 'yonetici') || g.aktif === false)) {
    const r = await tekSatir(c, `SELECT COUNT(*)::int AS n FROM kullanicilar WHERE rol = 'yonetici' AND aktif AND id <> $1`, [id]);
    if (r.n === 0) throw cakisma('En az bir aktif yönetici kalmalı');
  }
  await c.query(
    `UPDATE kullanicilar SET ad = COALESCE($2, ad), rol = COALESCE($3, rol), aktif = COALESCE($4, aktif),
       sifre_ozeti = COALESCE($5, sifre_ozeti) WHERE id = $1`,
    [id, g.ad?.trim() || null, g.rol ?? null, g.aktif ?? null, g.sifre ? await sifreOzetle(g.sifre) : null],
  );
  if (g.aktif === false || g.sifre) await c.query(`UPDATE oturumlar SET kapandi_at = now() WHERE kullanici_id = $1 AND kapandi_at IS NULL`, [id]);
  await gunlugeYaz(c, b, 'kullanicilar', id, 'guncellendi', { ad: g.ad, rol: g.rol, aktif: g.aktif, sifre_degisti: !!g.sifre });
}

export async function kullanicilar(c: Baglanti): Promise<MuhasebeKullanici[]> {
  return (await c.query(`${KULLANICI_SQL} ORDER BY aktif DESC, ad`)).rows;
}

export async function girisYap(db: Db, kullaniciAdi: string, sifre: string, sureSaat: number) {
  const k = await tekSatir(db, `SELECT id, sifre_ozeti, aktif FROM kullanicilar WHERE kullanici_adi = $1`, [
    String(kullaniciAdi ?? '').trim().toLowerCase(),
  ]);
  const dogru = k ? await sifreDogrula(String(sifre ?? ''), k.sifre_ozeti) : false;
  if (!k || !dogru || !k.aktif) throw new IsHatasi(401, 'Kullanıcı adı veya şifre hatalı', 'OTURUM_GEREKLI');
  const token = yeniToken();
  await db.query(
    `INSERT INTO oturumlar (id, kullanici_id, token_ozeti, son_kullanim) VALUES ($1,$2,$3, now() + make_interval(hours => $4))`,
    [yeniId(), k.id, tokenOzeti(token), sureSaat],
  );
  const kullanici = (await tekSatir<MuhasebeKullanici>(db, `${KULLANICI_SQL} WHERE id = $1`, [k.id]))!;
  await gunlugeYaz(db, { tur: 'kullanici', kullanici }, 'oturumlar', null, 'giris');
  return { token, kullanici };
}

export async function oturumBul(db: Db, token: string, sureSaat: number): Promise<MuhasebeKullanici | null> {
  const r = await tekSatir(
    db,
    `UPDATE oturumlar o SET son_kullanim = now() + make_interval(hours => $2)
     FROM kullanicilar k
     WHERE o.token_ozeti = $1 AND o.kapandi_at IS NULL AND o.son_kullanim > now() AND k.id = o.kullanici_id AND k.aktif
     RETURNING k.id, k.ad, k.kullanici_adi, k.rol, k.aktif`,
    [tokenOzeti(token), sureSaat],
  );
  return r;
}

export async function cikisYap(db: Db, token: string) {
  await db.query(`UPDATE oturumlar SET kapandi_at = now() WHERE token_ozeti = $1`, [tokenOzeti(token)]);
}

import type pg from 'pg';
import type { Aktor, Cari, CariTuru, Fis, FisGirdisi, FisKaynagi, FisSatiri, Hesap } from '@marangoz/shared';
import { type Baglanti, tekSatir, yeniId } from '../db';
import { bulunamadi, cakisma, gecersiz } from '../hatalar';
import { type Baglam, aktorId, yetkiGerekli } from '../baglam';
import { gunlugeYaz } from '../gunluk';
import { tarihGecerli, bugun } from '../tarih';

// Hesaplar ------------------------------------------------------------------

const HESAP_SQL = `SELECT h.kod, h.ad, h.ust_kod, h.tur, h.aktif,
  NOT EXISTS (SELECT 1 FROM hesaplar x WHERE x.ust_kod = h.kod) AS kayit_yapilabilir FROM hesaplar h`;

export async function hesapListesi(c: Baglanti): Promise<Hesap[]> {
  return (await c.query(`${HESAP_SQL} ORDER BY string_to_array(h.kod, '.')::int[]`)).rows;
}

export async function hesapBul(c: Baglanti, kod: string): Promise<Hesap | null> {
  return tekSatir(c, `${HESAP_SQL} WHERE h.kod = $1`, [kod]);
}

export async function hesapEkle(c: Baglanti, b: Baglam, g: { ust_kod: string; kod?: string; ad: string }): Promise<Hesap> {
  yetkiGerekli(b, 'defter.yaz');
  const ust = await hesapBul(c, g.ust_kod);
  if (!ust) throw bulunamadi('Üst hesap bulunamadı');
  if (!g.ad?.trim()) throw gecersiz('Hesap adı girilmeli');
  if (await tekSatir(c, `SELECT 1 FROM fis_satirlari WHERE hesap_kodu = $1 LIMIT 1`, [ust.kod])) {
    throw cakisma(`${ust.kod} hesabına doğrudan kayıt yapılmış; alt hesap açılamaz`);
  }
  let kod = g.kod?.trim();
  if (!kod) {
    // Sıradaki boş alt numarayı ver: 770.13, 770.14 ...
    const r = await c.query(`SELECT kod FROM hesaplar WHERE ust_kod = $1`, [ust.kod]);
    const kullanilan = new Set(r.rows.map((x) => Number(x.kod.split('.').pop())));
    let n = 1;
    while (kullanilan.has(n)) n++;
    kod = `${ust.kod}.${String(n).padStart(2, '0')}`;
  }
  if (!kod.startsWith(ust.kod + '.') || !/^\d{2,3}$/.test(kod.slice(ust.kod.length + 1))) {
    throw gecersiz(`Alt hesap kodu ${ust.kod}.01 biçiminde olmalı`);
  }
  if (await hesapBul(c, kod)) throw cakisma('Bu hesap kodu zaten var');
  await c.query(`INSERT INTO hesaplar (kod, ad, ust_kod, tur) VALUES ($1,$2,$3,$4)`, [kod, g.ad.trim(), ust.kod, ust.tur]);
  await gunlugeYaz(c, b, 'hesaplar', kod, 'eklendi', { ad: g.ad.trim() });
  return (await hesapBul(c, kod))!;
}

export async function hesapGuncelle(c: Baglanti, b: Baglam, kod: string, g: { ad?: string; aktif?: boolean }) {
  yetkiGerekli(b, 'defter.yaz');
  if (!(await hesapBul(c, kod))) throw bulunamadi('Hesap bulunamadı');
  await c.query(`UPDATE hesaplar SET ad = COALESCE($2, ad), aktif = COALESCE($3, aktif) WHERE kod = $1`, [kod, g.ad?.trim() || null, g.aktif ?? null]);
  await gunlugeYaz(c, b, 'hesaplar', kod, 'guncellendi', g);
}

// Cariler -------------------------------------------------------------------

const CARI_SQL = `SELECT c.id, c.tur, c.unvan, c.vkn_tckn, c.vergi_dairesi, c.telefon, c.eposta, c.adres, c.iban, c.vade_gun,
  c.varsayilan_hesap, c.notu, c.aktif,
  COALESCE((SELECT SUM(s.borc - s.alacak) FROM fis_satirlari s JOIN fisler f ON f.id = s.fis_id
            WHERE s.cari_id = c.id AND f.durum = 'onayli'), 0)::int AS bakiye
  FROM cariler c`;

export async function cariListesi(c: Baglanti, tur?: CariTuru): Promise<Cari[]> {
  return (await c.query(`${CARI_SQL} WHERE ($1::text IS NULL OR c.tur = $1) ORDER BY c.aktif DESC, c.unvan`, [tur ?? null])).rows;
}

export async function cariBul(c: Baglanti, id: string): Promise<Cari | null> {
  return tekSatir(c, `${CARI_SQL} WHERE c.id = $1`, [id]);
}

type CariGirdisi = Partial<Omit<Cari, 'id' | 'bakiye'>>;

async function cariDogrula(c: Baglanti, g: CariGirdisi) {
  if (g.unvan !== undefined && !g.unvan?.trim()) throw gecersiz('Ünvan girilmeli');
  if (g.tur && !['tedarikci', 'musteri', 'diger'].includes(g.tur)) throw gecersiz('Geçersiz cari türü');
  if (g.vkn_tckn && !/^\d{10,11}$/.test(g.vkn_tckn)) throw gecersiz('Vergi no 10, T.C. kimlik no 11 haneli olmalı');
  if (g.varsayilan_hesap) {
    const h = await hesapBul(c, g.varsayilan_hesap);
    if (!h || !h.kayit_yapilabilir) throw gecersiz('Varsayılan hesap kayıt yapılabilir bir alt hesap olmalı');
  }
}

export async function cariEkle(c: Baglanti, b: Baglam, g: CariGirdisi & { unvan: string; tur: CariTuru }): Promise<Cari> {
  yetkiGerekli(b, 'defter.yaz');
  await cariDogrula(c, g);
  const vkn = g.vkn_tckn?.trim() || null;
  if (vkn && (await tekSatir(c, `SELECT 1 FROM cariler WHERE vkn_tckn = $1`, [vkn]))) throw cakisma('Bu vergi numarasıyla bir cari var');
  const id = yeniId();
  const varsayilan = g.varsayilan_hesap ?? (g.tur === 'tedarikci' ? '320.01' : g.tur === 'musteri' ? '120.01' : null);
  await c.query(
    `INSERT INTO cariler (id, tur, unvan, vkn_tckn, vergi_dairesi, telefon, eposta, adres, iban, vade_gun, varsayilan_hesap, notu)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [id, g.tur, g.unvan.trim(), vkn, g.vergi_dairesi ?? null, g.telefon ?? null, g.eposta ?? null, g.adres ?? null, g.iban ?? null, g.vade_gun ?? 0, varsayilan, g.notu ?? null],
  );
  await gunlugeYaz(c, b, 'cariler', id, 'eklendi', { unvan: g.unvan, tur: g.tur });
  return (await cariBul(c, id))!;
}

export async function cariGuncelle(c: Baglanti, b: Baglam, id: string, g: CariGirdisi) {
  yetkiGerekli(b, 'defter.yaz');
  if (!(await cariBul(c, id))) throw bulunamadi('Cari bulunamadı');
  await cariDogrula(c, g);
  const alanlar = ['tur', 'unvan', 'vkn_tckn', 'vergi_dairesi', 'telefon', 'eposta', 'adres', 'iban', 'vade_gun', 'varsayilan_hesap', 'notu', 'aktif'] as const;
  const set: string[] = [];
  const deger: unknown[] = [id];
  for (const a of alanlar) {
    if (g[a] === undefined) continue;
    deger.push(typeof g[a] === 'string' ? (g[a] as string).trim() || null : g[a]);
    set.push(`${a} = $${deger.length}`);
  }
  if (!set.length) return;
  await c.query(`UPDATE cariler SET ${set.join(', ')} WHERE id = $1`, deger);
  await gunlugeYaz(c, b, 'cariler', id, 'guncellendi', g);
}

// Fişler ------------------------------------------------------------------

const FIS_SQL = `SELECT f.id, f.yevmiye_no, f.tarih, f.aciklama, f.durum, f.kaynak, f.kaynak_ref, f.kaynak_alt,
  f.belge_turu, f.belge_no, f.belge_tarihi, f.hazirlayan_turu, hk.ad AS hazirlayan_adi, f.gerekce, f.inceleme_notu,
  f.onaylayan_turu, ok.ad AS onaylayan_adi, f.onay_zamani, f.red_sebebi, f.ters_kaydi_fis_id, f.belge_id, f.ajan_calisma_id,
  (SELECT b.ad FROM belgeler b WHERE b.id = f.belge_id) AS belge_adi,
  (SELECT t.id FROM fisler t WHERE t.ters_kaydi_fis_id = f.id AND t.durum <> 'reddedildi' LIMIT 1) AS ters_kayit_id,
  f.created_at,
  COALESCE((SELECT SUM(borc) FROM fis_satirlari WHERE fis_id = f.id), 0)::int AS borc_toplami,
  COALESCE((SELECT SUM(alacak) FROM fis_satirlari WHERE fis_id = f.id), 0)::int AS alacak_toplami
  FROM fisler f
  LEFT JOIN kullanicilar hk ON hk.id = f.hazirlayan_id
  LEFT JOIN kullanicilar ok ON ok.id = f.onaylayan_id`;

export async function fisDetayi(c: Baglanti, id: string): Promise<Fis> {
  const f = await tekSatir<Fis>(c, `${FIS_SQL} WHERE f.id = $1`, [id]);
  if (!f) throw bulunamadi('Fiş bulunamadı');
  f.satirlar = (
    await c.query(
      `SELECT s.id, s.sira, s.hesap_kodu, h.ad AS hesap_adi, s.cari_id, ca.unvan AS cari_unvan, s.aciklama, s.borc, s.alacak
       FROM fis_satirlari s JOIN hesaplar h ON h.kod = s.hesap_kodu LEFT JOIN cariler ca ON ca.id = s.cari_id
       WHERE s.fis_id = $1 ORDER BY s.sira`,
      [id],
    )
  ).rows;
  return f;
}

export interface FisFiltresi {
  durum?: string;
  kaynak?: string;
  baslangic?: string;
  bitis?: string;
  arama?: string;
  limit?: number;
  sayfa?: number;
}

export async function fisListesi(c: Baglanti, f: FisFiltresi): Promise<{ fisler: Fis[]; toplam: number }> {
  const kosul: string[] = [];
  const p: unknown[] = [];
  const ekle = (sql: string, v: unknown) => {
    p.push(v);
    kosul.push(sql.replace('?', `$${p.length}`));
  };
  if (f.durum) ekle('f.durum = ?', f.durum);
  if (f.kaynak) ekle('f.kaynak = ?', f.kaynak);
  if (f.baslangic) ekle('f.tarih >= ?::date', f.baslangic);
  if (f.bitis) ekle('f.tarih <= ?::date', f.bitis);
  if (f.arama?.trim()) ekle(`(f.aciklama ILIKE ? OR f.belge_no ILIKE $${p.length + 1} OR f.yevmiye_no::text = trim($${p.length + 1}, '%'))`, `%${f.arama.trim()}%`);
  const where = kosul.length ? `WHERE ${kosul.join(' AND ')}` : '';
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 500);
  const sayfa = Math.max(f.sayfa ?? 1, 1);
  const toplam = (await tekSatir(c, `SELECT COUNT(*)::int AS n FROM fisler f ${where}`, p)).n;
  const sira = f.durum === 'taslak' ? 'f.tarih, f.created_at' : 'f.tarih DESC, f.yevmiye_no DESC NULLS FIRST, f.created_at DESC';
  const fisler = (await c.query(`${FIS_SQL} ${where} ORDER BY ${sira} LIMIT ${limit} OFFSET ${(sayfa - 1) * limit}`, p)).rows;
  return { fisler, toplam };
}

/** Satırları doğrular: her satır tek tarafa pozitif tam sayı, hesap kayıt yapılabilir, fiş dengeli. */
async function satirlariDogrula(c: Baglanti, satirlar: FisGirdisi['satirlar']) {
  if (!Array.isArray(satirlar) || satirlar.length < 2) throw gecersiz('Fişte en az iki satır olmalı');
  if (satirlar.length > 500) throw gecersiz('Bir fişte en fazla 500 satır olabilir');
  let borc = 0;
  let alacak = 0;
  for (const [i, s] of satirlar.entries()) {
    const n = i + 1;
    const b = s.borc ?? 0;
    const a = s.alacak ?? 0;
    if (!Number.isInteger(b) || !Number.isInteger(a) || b < 0 || a < 0) throw gecersiz(`${n}. satır: tutar kuruş cinsinden pozitif tam sayı olmalı`);
    if ((b > 0) === (a > 0)) throw gecersiz(`${n}. satır: borç veya alacaktan yalnızca biri girilmeli`);
    const h = await hesapBul(c, s.hesap_kodu);
    if (!h) throw gecersiz(`${n}. satır: ${s.hesap_kodu} hesabı yok`);
    if (!h.kayit_yapilabilir) throw gecersiz(`${n}. satır: ${h.kod} ${h.ad} ana hesaptır; alt hesabına kayıt yapın`);
    if (!h.aktif) throw gecersiz(`${n}. satır: ${h.kod} hesabı pasif`);
    if (s.cari_id && !(await tekSatir(c, `SELECT 1 FROM cariler WHERE id = $1`, [s.cari_id]))) throw gecersiz(`${n}. satır: cari bulunamadı`);
    borc += b;
    alacak += a;
  }
  if (borc !== alacak) throw gecersiz(`Fiş dengesiz: borç ${borc / 100} TL, alacak ${alacak / 100} TL`);
}

function fisBasligiDogrula(g: FisGirdisi) {
  if (!tarihGecerli(g.tarih)) throw gecersiz('Geçersiz tarih (YYYY-AA-GG)');
  if (g.belge_tarihi && !tarihGecerli(g.belge_tarihi)) throw gecersiz('Geçersiz belge tarihi');
  if (!g.aciklama?.trim()) throw gecersiz('Fiş açıklaması girilmeli');
}

async function satirlariYaz(c: Baglanti, fisId: string, satirlar: FisGirdisi['satirlar']) {
  for (const [i, s] of satirlar.entries()) {
    await c.query(
      `INSERT INTO fis_satirlari (id, fis_id, sira, hesap_kodu, cari_id, aciklama, borc, alacak) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [yeniId(), fisId, i + 1, s.hesap_kodu, s.cari_id ?? null, s.aciklama?.trim() || null, s.borc ?? 0, s.alacak ?? 0],
    );
  }
}

export interface FisSecenekleri {
  kaynak?: FisKaynagi;
  kaynak_ref?: string;
  kaynak_alt?: string;
  gerekce?: string | null;
  inceleme_notu?: string | null;
  ters_kaydi_fis_id?: string;
  /** Ajanın hazırladığı fişler için 'claude' */
  hazirlayan?: Aktor;
  belge_id?: string | null;
}

/** Taslak fiş oluşturur. Fiş onaylanana kadar deftere (mizan, rapor) girmez. */
export async function fisOlustur(c: Baglanti, b: Baglam, g: FisGirdisi, s: FisSecenekleri = {}): Promise<string> {
  yetkiGerekli(b, 'defter.yaz');
  fisBasligiDogrula(g);
  await satirlariDogrula(c, g.satirlar);
  const id = yeniId();
  const hazirlayan: Aktor = s.hazirlayan ?? (b.tur === 'kullanici' ? 'kullanici' : b.tur === 'claude' ? 'claude' : 'sistem');
  const kaynak = s.kaynak ?? (b.tur === 'claude' ? 'ajan' : 'elle');
  await c.query(
    `INSERT INTO fisler (id, tarih, aciklama, kaynak, kaynak_ref, kaynak_alt, belge_turu, belge_no, belge_tarihi,
       hazirlayan_turu, hazirlayan_id, gerekce, inceleme_notu, ters_kaydi_fis_id, ajan_calisma_id, belge_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      id,
      g.tarih,
      g.aciklama.trim(),
      kaynak,
      s.kaynak_ref ?? null,
      s.kaynak_alt ?? null,
      g.belge_turu?.trim() || null,
      g.belge_no?.trim() || null,
      g.belge_tarihi || null,
      hazirlayan,
      aktorId(b),
      s.gerekce ?? null,
      s.inceleme_notu ?? null,
      s.ters_kaydi_fis_id ?? null,
      b.tur === 'claude' ? b.calismaId : null,
      s.belge_id ?? null,
    ],
  );
  await satirlariYaz(c, id, g.satirlar);
  await gunlugeYaz(c, b, 'fisler', id, 'taslak_olusturuldu', { kaynak, aciklama: g.aciklama });
  return id;
}

async function taslakKilitle(c: Baglanti, id: string) {
  const f = await tekSatir(c, `SELECT id, durum FROM fisler WHERE id = $1 FOR UPDATE`, [id]);
  if (!f) throw bulunamadi('Fiş bulunamadı');
  if (f.durum !== 'taslak') throw cakisma(f.durum === 'onayli' ? 'Onaylı fiş değiştirilemez; ters kayıtla düzeltin' : 'Reddedilmiş fiş değiştirilemez');
  return f;
}

/** Taslağı düzeltir (başlık ve satırların tamamı yeniden yazılır). */
export async function fisGuncelle(c: pg.PoolClient, b: Baglam, id: string, g: FisGirdisi) {
  yetkiGerekli(b, 'defter.yaz');
  await taslakKilitle(c, id);
  fisBasligiDogrula(g);
  await satirlariDogrula(c, g.satirlar);
  await c.query(`UPDATE fisler SET tarih = $2, aciklama = $3, belge_turu = $4, belge_no = $5, belge_tarihi = $6 WHERE id = $1`, [
    id,
    g.tarih,
    g.aciklama.trim(),
    g.belge_turu?.trim() || null,
    g.belge_no?.trim() || null,
    g.belge_tarihi || null,
  ]);
  await c.query(`DELETE FROM fis_satirlari WHERE fis_id = $1`, [id]);
  await satirlariYaz(c, id, g.satirlar);
  await gunlugeYaz(c, b, 'fisler', id, 'taslak_duzeltildi', g);
}

/** Taslağı deftere kesinleştirir ve yevmiye numarası verir. Bundan sonra fiş değiştirilemez. */
export async function fisOnayla(c: pg.PoolClient, b: Baglam, id: string): Promise<number> {
  yetkiGerekli(b, 'defter.onayla');
  await taslakKilitle(c, id);
  const r = await tekSatir(
    c,
    `UPDATE fisler SET durum = 'onayli', yevmiye_no = nextval('yevmiye_no_sirasi'), onay_zamani = now(),
       onaylayan_turu = $2, onaylayan_id = $3 WHERE id = $1 RETURNING yevmiye_no`,
    [id, b.tur, aktorId(b)],
  );
  await gunlugeYaz(c, b, 'fisler', id, 'onaylandi', { yevmiye_no: r.yevmiye_no });
  return r.yevmiye_no;
}

export async function fisReddet(c: pg.PoolClient, b: Baglam, id: string, sebep: string) {
  yetkiGerekli(b, 'defter.onayla');
  if (!sebep?.trim()) throw gecersiz('Red sebebi girilmeli');
  await taslakKilitle(c, id);
  await c.query(`UPDATE fisler SET durum = 'reddedildi', red_sebebi = $2 WHERE id = $1`, [id, sebep.trim()]);
  await gunlugeYaz(c, b, 'fisler', id, 'reddedildi', { sebep: sebep.trim() });
}

/** Onaylı bir fişi tersine çeviren taslak hazırlar (borç ↔ alacak). Ters kayıt da onaylanınca etkili olur. */
export async function tersKayitHazirla(c: pg.PoolClient, b: Baglam, id: string, g: { tarih?: string; aciklama?: string }): Promise<string> {
  yetkiGerekli(b, 'defter.yaz');
  const f = await fisDetayi(c, id);
  if (f.durum !== 'onayli') throw cakisma('Yalnızca onaylı fişin ters kaydı yapılır');
  if (f.kaynak === 'ters_kayit') throw cakisma('Ters kaydın ters kaydı yapılamaz; yeni bir fiş hazırlayın');
  if (f.ters_kayit_id) throw cakisma('Bu fişin zaten bir ters kaydı var');
  return fisOlustur(
    c,
    b,
    {
      tarih: g.tarih ?? bugun(),
      aciklama: g.aciklama?.trim() || `Ters kayıt: yevmiye ${f.yevmiye_no} - ${f.aciklama}`,
      belge_turu: f.belge_turu,
      belge_no: f.belge_no,
      belge_tarihi: f.belge_tarihi,
      satirlar: f.satirlar!.map((s: FisSatiri) => ({ hesap_kodu: s.hesap_kodu, cari_id: s.cari_id, aciklama: s.aciklama, borc: s.alacak, alacak: s.borc })),
    },
    { kaynak: 'ters_kayit', ters_kaydi_fis_id: id },
  );
}

export async function onayBekleyenSayisi(c: Baglanti): Promise<number> {
  return (await tekSatir(c, `SELECT COUNT(*)::int AS n FROM fisler WHERE durum = 'taslak'`)).n;
}

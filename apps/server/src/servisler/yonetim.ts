import type pg from 'pg';
import { tekSatir, yeniId } from '../db';
import { bulunamadi, gecersiz } from '../hatalar';
import { denetimYaz } from '../olaylar';
import { pinGecerliMi, pinOzetle } from '../guvenlik';
import type { Baglam } from '../baglam';
import { yetkiGerekli } from './oturum';

type C = pg.PoolClient;

/**
 * Tek bir tabloya genel ekleme/güncelleme. Alan adları çağıran tarafından sabit listeden gelir
 * (kullanıcı girdisinden değil), değerler parametre olarak geçer.
 */
async function kaydet(
  c: C,
  b: Baglam,
  tablo: string,
  izinli: readonly string[],
  id: string | null,
  veri: Record<string, unknown>,
): Promise<string> {
  yetkiGerekli(b, 'yonetim');
  const alanlar = Object.keys(veri).filter((k) => izinli.includes(k) && veri[k] !== undefined);
  if (id) {
    const eski = await tekSatir(c, `SELECT * FROM ${tablo} WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
    if (!eski) throw bulunamadi('Kayıt bulunamadı');
    if (alanlar.length === 0) return id;
    const set = alanlar.map((a, i) => `${a} = $${i + 2}`).join(', ');
    await c.query(`UPDATE ${tablo} SET ${set} WHERE id = $1`, [id, ...alanlar.map((a) => veri[a])]);
    const degisen = Object.fromEntries(alanlar.map((a) => [a, eski[a]]));
    await denetimYaz(c, b, tablo, id, 'guncellendi', degisen, Object.fromEntries(alanlar.map((a) => [a, veri[a]])));
    return id;
  }
  const yeni = yeniId();
  const sutunlar = ['id', 'created_by', 'device_id', ...alanlar];
  const degerler = [yeni, b.personel.id, b.cihazId, ...alanlar.map((a) => veri[a])];
  await c.query(
    `INSERT INTO ${tablo} (${sutunlar.join(', ')}) VALUES (${sutunlar.map((_, i) => `$${i + 1}`).join(', ')})`,
    degerler,
  );
  await denetimYaz(c, b, tablo, yeni, 'eklendi', null, Object.fromEntries(alanlar.map((a) => [a, veri[a]])));
  return yeni;
}

async function sil(c: C, b: Baglam, tablo: string, id: string) {
  yetkiGerekli(b, 'yonetim');
  const r = await c.query(`UPDATE ${tablo} SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (r.rowCount === 0) throw bulunamadi('Kayıt bulunamadı');
  await denetimYaz(c, b, tablo, id, 'silindi', null, null);
}

export const URUN_ALANLARI = ['kategori_id', 'ad', 'fiyat', 'kdv_orani', 'istasyon_id', 'aktif', 'sira', 'okc_departman'] as const;
export const MASA_ALANLARI = ['bolge_id', 'ad', 'kapasite', 'x', 'y', 'genislik', 'yukseklik', 'sekil'] as const;
export const KATEGORI_ALANLARI = ['ad', 'sira', 'renk'] as const;
export const BOLGE_ALANLARI = ['ad', 'sira', 'servis_ucreti_orani'] as const;
export const OKC_ALANLARI = ['ad', 'banka', 'sicil_no', 'ip', 'port', 'surucu', 'kdv_departmanlari', 'aktif', 'sira'] as const;
export const ISTASYON_ALANLARI = ['ad', 'yazici_ip', 'yazici_port', 'yedek_yazici_ip', 'yedek_yazici_port', 'ekran_var', 'sira'] as const;

export async function urunKaydet(c: C, b: Baglam, id: string | null, veri: Record<string, unknown>, secenekGrubuIdleri?: string[]) {
  const urunId = await kaydet(c, b, 'urunler', URUN_ALANLARI, id, veri);
  if (secenekGrubuIdleri) {
    await c.query(`DELETE FROM urun_secenek_gruplari WHERE urun_id = $1`, [urunId]);
    for (const [i, g] of secenekGrubuIdleri.entries()) {
      await c.query(`INSERT INTO urun_secenek_gruplari (urun_id, grup_id, sira) VALUES ($1,$2,$3)`, [urunId, g, i]);
    }
    await denetimYaz(c, b, 'urun_secenek_gruplari', urunId, 'guncellendi', null, secenekGrubuIdleri);
  }
  return urunId;
}

export const masaKaydet = (c: C, b: Baglam, id: string | null, v: Record<string, unknown>) => kaydet(c, b, 'masalar', MASA_ALANLARI, id, v);
export const kategoriKaydet = (c: C, b: Baglam, id: string | null, v: Record<string, unknown>) =>
  kaydet(c, b, 'kategoriler', KATEGORI_ALANLARI, id, v);
export const bolgeKaydet = (c: C, b: Baglam, id: string | null, v: Record<string, unknown>) => kaydet(c, b, 'bolgeler', BOLGE_ALANLARI, id, v);
export const istasyonKaydet = (c: C, b: Baglam, id: string | null, v: Record<string, unknown>) =>
  kaydet(c, b, 'istasyonlar', ISTASYON_ALANLARI, id, v);

export async function masaSil(c: C, b: Baglam, id: string) {
  const acik = await tekSatir(c, `SELECT 1 FROM adisyonlar WHERE masa_id = $1 AND durum IN ('acik','hesap_istendi')`, [id]);
  if (acik) throw gecersiz('Açık adisyonu olan masa silinemez');
  await sil(c, b, 'masalar', id);
}

export const urunSil = (c: C, b: Baglam, id: string) => sil(c, b, 'urunler', id);

export async function personelKaydet(
  c: C,
  b: Baglam,
  id: string | null,
  v: { ad?: string; rol?: string; aktif?: boolean; pin?: string; sira?: number },
) {
  const veri: Record<string, unknown> = { ad: v.ad, rol: v.rol, aktif: v.aktif, sira: v.sira };
  if (v.pin !== undefined) {
    if (!pinGecerliMi(v.pin)) throw gecersiz('PIN 4-6 haneli rakam olmalı');
    veri.pin_ozeti = await pinOzetle(v.pin);
  } else if (!id) {
    throw gecersiz('Yeni personel için PIN girilmeli');
  }
  const pid = await kaydet(c, b, 'personel', ['ad', 'rol', 'aktif', 'sira', 'pin_ozeti'], id, veri);
  if (v.aktif === false || v.pin !== undefined) {
    // Pasife alınan veya PIN'i değişen personelin açık oturumları kapanır
    await c.query(`UPDATE oturumlar SET kapandi_at = now() WHERE personel_id = $1 AND kapandi_at IS NULL`, [pid]);
  }
  return pid;
}

export async function personelListesi(db: pg.Pool, hepsi = false) {
  return (
    await db.query(
      `SELECT id, ad, rol, aktif FROM personel WHERE deleted_at IS NULL ${hepsi ? '' : 'AND aktif'} ORDER BY sira, ad`,
    )
  ).rows;
}

export async function yonetimUrunleri(db: pg.Pool) {
  return (
    await db.query(
      `SELECT u.id, u.kategori_id, u.ad, u.fiyat, u.kdv_orani, u.istasyon_id, u.aktif, u.sira,
              COALESCE(array_agg(ug.grup_id ORDER BY ug.sira) FILTER (WHERE ug.grup_id IS NOT NULL), '{}') AS secenek_grubu_idleri
       FROM urunler u LEFT JOIN urun_secenek_gruplari ug ON ug.urun_id = u.id
       WHERE u.deleted_at IS NULL GROUP BY u.id ORDER BY u.sira, u.ad`,
    )
  ).rows;
}

/** Aynı ada sahip aktif masa varsa (hangi bölgede olursa olsun) hata verir; garson masaları adıyla tanır. */
async function masaAdlariBos(c: C, adlar: string[]) {
  const r = await c.query(`SELECT ad FROM masalar WHERE deleted_at IS NULL AND lower(ad) = ANY($1)`, [adlar.map((a) => a.toLowerCase())]);
  if (r.rows.length > 0) throw gecersiz(`Bu adla masa zaten var: ${r.rows.map((x) => x.ad).join(', ')}`);
}

export async function masaEkle(c: C, b: Baglam, v: Record<string, unknown> & { ad: string }) {
  await masaAdlariBos(c, [v.ad]);
  return kaydet(c, b, 'masalar', MASA_ALANLARI, null, v);
}

export interface TopluMasaGirdisi {
  bolge_id: string;
  onek: string;
  baslangic: number;
  adet: number;
  kapasite: number;
  sekil: 'kare' | 'yuvarlak';
}

/** Bölgeye ardışık numaralı masalar ekler (ör. B1…B40); mevcut masaların altına ızgara halinde yerleştirir. */
export async function topluMasaEkle(c: C, b: Baglam, g: TopluMasaGirdisi): Promise<string[]> {
  yetkiGerekli(b, 'yonetim');
  const bolge = await tekSatir(c, `SELECT id FROM bolgeler WHERE id = $1 AND deleted_at IS NULL`, [g.bolge_id]);
  if (!bolge) throw bulunamadi('Bölge bulunamadı');
  const adlar = Array.from({ length: g.adet }, (_, i) => `${g.onek.trim()}${g.baslangic + i}`);
  await masaAdlariBos(c, adlar);
  const alt = await tekSatir(
    c,
    `SELECT COALESCE(MAX(y + yukseklik), 0)::int AS alt FROM masalar WHERE bolge_id = $1 AND deleted_at IS NULL`,
    [g.bolge_id],
  );
  const SUTUN = 6;
  const baslangicY = alt.alt === 0 ? 30 : alt.alt + 40;
  const idler: string[] = [];
  for (const [i, ad] of adlar.entries()) {
    idler.push(
      await kaydet(c, b, 'masalar', MASA_ALANLARI, null, {
        bolge_id: g.bolge_id,
        ad,
        kapasite: g.kapasite,
        x: 30 + (i % SUTUN) * 160,
        y: baslangicY + Math.floor(i / SUTUN) * 140,
        genislik: 120,
        yukseklik: 100,
        sekil: g.sekil,
      }),
    );
  }
  return idler;
}

export async function bolgeSil(c: C, b: Baglam, id: string) {
  const r = await tekSatir(c, `SELECT COUNT(*)::int AS adet FROM masalar WHERE bolge_id = $1 AND deleted_at IS NULL`, [id]);
  if (r.adet > 0) throw gecersiz(`Bölgede ${r.adet} masa var. Önce masaları silin veya başka bölgeye taşıyın.`);
  await sil(c, b, 'bolgeler', id);
}

// Yazar kasa POS (ÖKC) cihazları -----------------------------------------------

const OKC_SQL = `SELECT id, ad, banka, sicil_no, ip, port, surucu, kdv_departmanlari, aktif, sira
  FROM okc_cihazlari WHERE deleted_at IS NULL`;

/** Ödeme ekranı için: yalnızca aktif cihazlar */
export async function okcCihazlari(db: pg.Pool | C, hepsi = false) {
  return (await db.query(`${OKC_SQL}${hepsi ? '' : ' AND aktif'} ORDER BY sira, ad`)).rows;
}

export async function okcCihaziKaydet(c: C, b: Baglam, id: string | null, veri: Record<string, unknown>) {
  if (veri.kdv_departmanlari !== undefined) veri = { ...veri, kdv_departmanlari: JSON.stringify(veri.kdv_departmanlari) };
  return kaydet(c, b, 'okc_cihazlari', OKC_ALANLARI, id, veri);
}

export async function okcCihaziSil(c: C, b: Baglam, id: string) {
  await sil(c, b, 'okc_cihazlari', id);
}

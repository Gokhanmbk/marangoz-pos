import { kdvAyristir, oranlaDagit, type AdisyonDetayi, type AdisyonTuru, type OdemeYontemi } from '@marangoz/shared';
import type pg from 'pg';
import { tekSatir, yeniId } from '../db';
import { bulunamadi, cakisma, gecersiz, IsHatasi } from '../hatalar';
import { olayYaz } from '../olaylar';
import type { Baglam } from '../baglam';
import type { MutfakFisiYazdirma } from '../yazici';
import { yetkiGerekli, yetkiVeyaOnay, type OnayGirdisi } from './oturum';
import { aktifVardiya } from './vardiya';
import { OKC_YONTEMLERI, type OkcCihazKaydi, type OkcYoneticisi } from '../okc';

type C = pg.PoolClient;

/** Servis sonuçları: işlem bittikten (commit) sonra basılacak mutfak fişleri */
export interface IslemSonucu {
  adisyon_id: string;
  fisler: MutfakFisiYazdirma[];
  /** Etkilenen diğer adisyon (aktarma, birleştirme) */
  diger_adisyon_id?: string;
}

interface AdisyonKaydi {
  id: string;
  no: number;
  tur: AdisyonTuru;
  durum: string;
  masa_id: string | null;
  garson_id: string;
}

interface SatirKaydi {
  id: string;
  adisyon_id: string;
  urun_id: string;
  ana_satir_id: string | null;
  urun_adi: string;
  istasyon_id: string | null;
  birim_fiyat: number;
  secenek_toplami: number;
  miktar: number;
  brut_tutar: number;
  indirim_tutari: number;
  tutar: number;
  kdv_orani: number;
  kdv_tutari: number;
  ikram: boolean;
  ikram_sebebi: string | null;
  iptal: boolean;
  iptal_sebebi: string | null;
  notu: string | null;
  koltuk_no: number | null;
  mutfaga_gonderim_zamani: Date | null;
  mutfak_durumu: string;
  odeme_id: string | null;
}

const ACIK_DURUMLAR = ['acik', 'hesap_istendi'];

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------

async function adisyonKilitle(c: C, id: string): Promise<AdisyonKaydi> {
  const a = await tekSatir<AdisyonKaydi>(
    c,
    `SELECT id, no, tur, durum, masa_id, garson_id FROM adisyonlar WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
    [id],
  );
  if (!a) throw bulunamadi('Adisyon bulunamadı');
  return a;
}

async function acikAdisyonKilitle(c: C, id: string): Promise<AdisyonKaydi> {
  const a = await adisyonKilitle(c, id);
  if (!ACIK_DURUMLAR.includes(a.durum)) throw cakisma('Adisyon kapalı');
  return a;
}

async function satirKilitle(c: C, adisyonId: string, satirId: string): Promise<SatirKaydi> {
  const s = await tekSatir<SatirKaydi>(
    c,
    `SELECT * FROM adisyon_satirlari WHERE id = $1 AND adisyon_id = $2 AND deleted_at IS NULL FOR UPDATE`,
    [satirId, adisyonId],
  );
  if (!s) throw bulunamadi('Satır bulunamadı');
  return s;
}

function hesapla(s: SatirKaydi): void {
  s.brut_tutar = (s.birim_fiyat + s.secenek_toplami) * s.miktar;
  if (s.ikram || s.iptal) s.indirim_tutari = 0;
  s.indirim_tutari = Math.min(s.indirim_tutari, s.brut_tutar);
  s.tutar = s.ikram || s.iptal ? 0 : s.brut_tutar - s.indirim_tutari;
  s.kdv_tutari = kdvAyristir(s.tutar, s.kdv_orani);
}

async function satirKaydet(c: C, s: SatirKaydi): Promise<void> {
  hesapla(s);
  await c.query(
    `UPDATE adisyon_satirlari SET adisyon_id=$2, miktar=$3, brut_tutar=$4, indirim_tutari=$5, tutar=$6, kdv_tutari=$7,
       ikram=$8, ikram_sebebi=$9, iptal=$10, iptal_sebebi=$11, odeme_id=$12
     WHERE id=$1`,
    [
      s.id,
      s.adisyon_id,
      s.miktar,
      s.brut_tutar,
      s.indirim_tutari,
      s.tutar,
      s.kdv_tutari,
      s.ikram,
      s.ikram_sebebi,
      s.iptal,
      s.iptal_sebebi,
      s.odeme_id,
    ],
  );
}

const satirOzeti = (s: SatirKaydi) => ({
  satir_id: s.id,
  urun_adi: s.urun_adi,
  miktar: s.miktar,
  tutar: s.tutar,
  indirim: s.indirim_tutari,
  ikram: s.ikram,
  iptal: s.iptal,
});

/**
 * Satırın `miktar` kadarlık kısmını ayrı bir satır olarak döndürür.
 * Miktarın tamamı istenirse satırın kendisi döner. İndirim miktarla orantılı paylaştırılır.
 */
async function satirBol(c: C, s: SatirKaydi, miktar: number, b: Baglam): Promise<SatirKaydi> {
  if (!Number.isInteger(miktar) || miktar <= 0 || miktar > s.miktar) throw gecersiz('Geçersiz miktar');
  if (miktar === s.miktar) return s;
  const yeni: SatirKaydi = { ...s, id: yeniId(), ana_satir_id: s.id, miktar };
  yeni.indirim_tutari = Math.round((s.indirim_tutari * miktar) / s.miktar);
  s.miktar -= miktar;
  s.indirim_tutari -= yeni.indirim_tutari;
  hesapla(yeni);
  await satirKaydet(c, s);
  await c.query(
    `INSERT INTO adisyon_satirlari (id, adisyon_id, urun_id, ana_satir_id, urun_adi, istasyon_id, birim_fiyat, secenek_toplami,
       miktar, brut_tutar, indirim_tutari, tutar, kdv_orani, kdv_tutari, ikram, ikram_sebebi, iptal, iptal_sebebi, notu,
       koltuk_no, mutfaga_gonderim_zamani, mutfak_durumu, odeme_id, created_by, device_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
    [
      yeni.id,
      yeni.adisyon_id,
      yeni.urun_id,
      yeni.ana_satir_id,
      yeni.urun_adi,
      yeni.istasyon_id,
      yeni.birim_fiyat,
      yeni.secenek_toplami,
      yeni.miktar,
      yeni.brut_tutar,
      yeni.indirim_tutari,
      yeni.tutar,
      yeni.kdv_orani,
      yeni.kdv_tutari,
      yeni.ikram,
      yeni.ikram_sebebi,
      yeni.iptal,
      yeni.iptal_sebebi,
      yeni.notu,
      yeni.koltuk_no,
      yeni.mutfaga_gonderim_zamani,
      yeni.mutfak_durumu,
      yeni.odeme_id,
      b.personel.id,
      b.cihazId,
    ],
  );
  await c.query(
    `INSERT INTO satir_secenekleri (id, satir_id, secenek_id, ad, ek_fiyat)
     SELECT gen_random_uuid(), $2, secenek_id, ad, ek_fiyat FROM satir_secenekleri WHERE satir_id = $1`,
    [s.id, yeni.id],
  );
  return yeni;
}

export async function toplamlar(c: pg.PoolClient | pg.Pool, adisyonId: string) {
  const r = await tekSatir(
    c,
    `SELECT
       COALESCE((SELECT SUM(tutar) FROM adisyon_satirlari WHERE adisyon_id = $1 AND NOT iptal AND deleted_at IS NULL), 0)::int AS toplam,
       COALESCE((SELECT SUM(indirim_tutari) FROM adisyon_satirlari WHERE adisyon_id = $1 AND NOT iptal AND deleted_at IS NULL), 0)::int AS indirim,
       COALESCE((SELECT SUM(tutar) FROM odemeler WHERE adisyon_id = $1 AND NOT iptal AND deleted_at IS NULL), 0)::int AS odenen,
       (SELECT COUNT(*) FROM adisyon_satirlari WHERE adisyon_id = $1 AND NOT iptal AND deleted_at IS NULL)::int AS aktif_satir`,
    [adisyonId],
  );
  return { ...r, kalan: r.toplam - r.odenen } as {
    toplam: number;
    indirim: number;
    odenen: number;
    kalan: number;
    aktif_satir: number;
  };
}

/** Hesap toplamı ödenen tutarın altına düşemez (önce ödeme iptal edilmeli). */
async function odenenAltinaDusmesin(c: C, adisyonId: string) {
  const t = await toplamlar(c, adisyonId);
  if (t.kalan < 0) throw cakisma('Bu işlemden sonra hesap, alınan ödemenin altına düşüyor. Önce ödemeyi iptal edin.');
}

async function fisOlustur(c: C, adisyonId: string, satirlar: SatirKaydi[], iptal = false): Promise<MutfakFisiYazdirma[]> {
  if (satirlar.length === 0) return [];
  const a = await tekSatir(
    c,
    `SELECT a.no, a.tur, m.ad AS masa_adi, p.ad AS garson_adi FROM adisyonlar a
     LEFT JOIN masalar m ON m.id = a.masa_id JOIN personel p ON p.id = a.garson_id WHERE a.id = $1`,
    [adisyonId],
  );
  const istasyonIdleri = [...new Set(satirlar.map((s) => s.istasyon_id).filter(Boolean))] as string[];
  if (istasyonIdleri.length === 0) return [];
  const ist = await c.query(`SELECT id, ad, yazici_ip, yazici_port FROM istasyonlar WHERE id = ANY($1)`, [istasyonIdleri]);
  const secenekler = await c.query(
    `SELECT satir_id, ad FROM satir_secenekleri WHERE satir_id = ANY($1) ORDER BY ad`,
    [satirlar.map((s) => s.id)],
  );
  return ist.rows.map((i) => ({
    istasyon_id: i.id,
    adisyon_id: adisyonId,
    istasyon_adi: i.ad,
    yazici_ip: i.yazici_ip,
    yazici_port: i.yazici_port,
    adisyon_no: a.no,
    masa_adi: a.masa_adi,
    tur: a.tur,
    garson_adi: a.garson_adi,
    zaman: new Date(),
    iptal,
    satirlar: satirlar
      .filter((s) => s.istasyon_id === i.id)
      .map((s) => ({
        miktar: s.miktar,
        urun_adi: s.urun_adi,
        not: s.notu,
        secenekler: secenekler.rows.filter((x) => x.satir_id === s.id).map((x) => x.ad),
      })),
  }));
}

// ---------------------------------------------------------------------------
// Adisyon açma ve ürün ekleme
// ---------------------------------------------------------------------------

export interface AdisyonAcGirdisi {
  tur: AdisyonTuru;
  masa_id?: string | null;
  kisi_sayisi?: number | null;
  musteri_adi?: string | null;
}

export async function adisyonAc(c: C, b: Baglam, g: AdisyonAcGirdisi): Promise<IslemSonucu> {
  yetkiGerekli(b, 'adisyon.ac');
  if (g.tur === 'masa') {
    if (!g.masa_id) throw gecersiz('Masa seçilmedi');
    const masa = await tekSatir(c, `SELECT id FROM masalar WHERE id = $1 AND deleted_at IS NULL`, [g.masa_id]);
    if (!masa) throw bulunamadi('Masa bulunamadı');
  }
  const id = yeniId();
  const vardiya = await aktifVardiya(c);
  try {
    await c.query('SAVEPOINT adisyon_ac');
    await c.query(
      `INSERT INTO adisyonlar (id, tur, masa_id, garson_id, kisi_sayisi, musteri_adi, vardiya_id, created_by, device_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$4,$8)`,
      [id, g.tur, g.tur === 'masa' ? g.masa_id : null, b.personel.id, g.kisi_sayisi ?? null, g.musteri_adi ?? null, vardiya?.id ?? null, b.cihazId],
    );
  } catch (e: any) {
    await c.query('ROLLBACK TO SAVEPOINT adisyon_ac');
    if (e.code === '23505') throw cakisma('Bu masada zaten açık bir adisyon var');
    throw e;
  }
  await olayYaz(c, b, {
    adisyon_id: id,
    olay_tipi: 'adisyon_acildi',
    sonraki: { tur: g.tur, masa_id: g.masa_id ?? null, kisi_sayisi: g.kisi_sayisi ?? null, musteri_adi: g.musteri_adi ?? null },
  });
  return { adisyon_id: id, fisler: [] };
}

export interface SatirEkleGirdisi {
  urun_id: string;
  miktar: number;
  secenek_idleri?: string[];
  not?: string | null;
  koltuk_no?: number | null;
}

export async function satirEkle(c: C, b: Baglam, adisyonId: string, kalemler: SatirEkleGirdisi[]): Promise<IslemSonucu> {
  yetkiGerekli(b, 'satir.ekle');
  const a = await acikAdisyonKilitle(c, adisyonId);
  if (kalemler.length === 0) throw gecersiz('Ürün seçilmedi');

  const eklenen: SatirKaydi[] = [];
  for (const k of kalemler) {
    if (!Number.isInteger(k.miktar) || k.miktar <= 0 || k.miktar > 999) throw gecersiz('Geçersiz miktar');
    const u = await tekSatir(
      c,
      `SELECT id, ad, fiyat, kdv_orani, istasyon_id FROM urunler WHERE id = $1 AND aktif AND deleted_at IS NULL`,
      [k.urun_id],
    );
    if (!u) throw bulunamadi('Ürün bulunamadı veya satışta değil');

    // Seçenekleri doğrula: ürünün gruplarına ait olmalı, zorunlu gruplar seçilmeli, tekli gruplarda tek seçim
    const secIdleri = [...new Set(k.secenek_idleri ?? [])];
    const gruplar = (
      await c.query(
        `SELECT g.id, g.ad, g.coklu, g.zorunlu FROM urun_secenek_gruplari ug JOIN secenek_gruplari g ON g.id = ug.grup_id
         WHERE ug.urun_id = $1 AND g.deleted_at IS NULL`,
        [u.id],
      )
    ).rows;
    const secilenler = secIdleri.length
      ? (
          await c.query(
            `SELECT id, grup_id, ad, ek_fiyat FROM secenekler WHERE id = ANY($1) AND deleted_at IS NULL`,
            [secIdleri],
          )
        ).rows
      : [];
    if (secilenler.length !== secIdleri.length) throw gecersiz('Geçersiz seçenek');
    for (const s of secilenler) {
      if (!gruplar.some((g) => g.id === s.grup_id)) throw gecersiz(`"${s.ad}" bu ürün için geçerli değil`);
    }
    for (const g of gruplar) {
      const adet = secilenler.filter((s) => s.grup_id === g.id).length;
      if (g.zorunlu && adet === 0) throw gecersiz(`${u.ad}: "${g.ad}" seçimi zorunlu`);
      if (!g.coklu && adet > 1) throw gecersiz(`${u.ad}: "${g.ad}" için tek seçim yapılabilir`);
    }

    const s: SatirKaydi = {
      id: yeniId(),
      adisyon_id: a.id,
      urun_id: u.id,
      ana_satir_id: null,
      urun_adi: u.ad,
      istasyon_id: u.istasyon_id,
      birim_fiyat: u.fiyat,
      secenek_toplami: secilenler.reduce((t, x) => t + x.ek_fiyat, 0),
      miktar: k.miktar,
      brut_tutar: 0,
      indirim_tutari: 0,
      tutar: 0,
      kdv_orani: u.kdv_orani,
      kdv_tutari: 0,
      ikram: false,
      ikram_sebebi: null,
      iptal: false,
      iptal_sebebi: null,
      notu: k.not?.trim() || null,
      koltuk_no: k.koltuk_no ?? null,
      mutfaga_gonderim_zamani: null,
      mutfak_durumu: 'bekliyor',
      odeme_id: null,
    };
    hesapla(s);
    await c.query(
      `INSERT INTO adisyon_satirlari (id, adisyon_id, urun_id, urun_adi, istasyon_id, birim_fiyat, secenek_toplami, miktar,
         brut_tutar, indirim_tutari, tutar, kdv_orani, kdv_tutari, notu, koltuk_no, created_by, device_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        s.id,
        s.adisyon_id,
        s.urun_id,
        s.urun_adi,
        s.istasyon_id,
        s.birim_fiyat,
        s.secenek_toplami,
        s.miktar,
        s.brut_tutar,
        s.indirim_tutari,
        s.tutar,
        s.kdv_orani,
        s.kdv_tutari,
        s.notu,
        s.koltuk_no,
        b.personel.id,
        b.cihazId,
      ],
    );
    for (const sec of secilenler) {
      await c.query(`INSERT INTO satir_secenekleri (id, satir_id, secenek_id, ad, ek_fiyat) VALUES ($1,$2,$3,$4,$5)`, [
        yeniId(),
        s.id,
        sec.id,
        sec.ad,
        sec.ek_fiyat,
      ]);
    }
    eklenen.push(s);
  }

  if (a.durum === 'hesap_istendi') await c.query(`UPDATE adisyonlar SET durum = 'acik' WHERE id = $1`, [a.id]);
  await olayYaz(c, b, { adisyon_id: a.id, olay_tipi: 'satir_eklendi', sonraki: eklenen.map(satirOzeti) });
  return { adisyon_id: a.id, fisler: [] };
}

/** Gönderilmemiş satırları mutfağa/bara iletir ve basılacak fişleri döndürür. */
export async function gonder(c: C, b: Baglam, adisyonId: string): Promise<IslemSonucu> {
  yetkiGerekli(b, 'satir.ekle');
  const a = await acikAdisyonKilitle(c, adisyonId);
  return { adisyon_id: a.id, fisler: await bekleyenleriGonder(c, b, a.id) };
}

async function bekleyenleriGonder(c: C, b: Baglam, adisyonId: string): Promise<MutfakFisiYazdirma[]> {
  const r = await c.query<SatirKaydi>(
    `UPDATE adisyon_satirlari SET mutfaga_gonderim_zamani = now(),
       mutfak_durumu = CASE WHEN istasyon_id IS NULL THEN 'servis' ELSE 'bekliyor' END
     WHERE adisyon_id = $1 AND mutfaga_gonderim_zamani IS NULL AND NOT iptal AND deleted_at IS NULL
     RETURNING *`,
    [adisyonId],
  );
  if (r.rows.length === 0) return [];
  r.rows.sort((x, y) => x.id.localeCompare(y.id));
  await olayYaz(c, b, { adisyon_id: adisyonId, olay_tipi: 'mutfaga_gonderildi', sonraki: r.rows.map(satirOzeti) });
  return fisOlustur(c, adisyonId, r.rows);
}

// ---------------------------------------------------------------------------
// İptal, ikram, indirim
// ---------------------------------------------------------------------------

export interface HassasIslemGirdisi {
  miktar?: number;
  sebep?: string;
  onay?: OnayGirdisi;
}

export async function satirIptal(
  c: C,
  b: Baglam,
  adisyonId: string,
  satirId: string,
  g: HassasIslemGirdisi,
): Promise<IslemSonucu> {
  const a = await acikAdisyonKilitle(c, adisyonId);
  const s = await satirKilitle(c, a.id, satirId);
  if (s.iptal) throw cakisma('Satır zaten iptal edilmiş');
  if (s.odeme_id) throw cakisma('Ödemesi alınmış satır iptal edilemez');

  const gonderildi = s.mutfaga_gonderim_zamani !== null;
  let onaylayan: string | null = null;
  if (gonderildi) {
    if (!g.sebep?.trim()) throw gecersiz('İptal sebebi seçilmeli');
    onaylayan = await yetkiVeyaOnay(c, b, 'satir.iptal', g.onay);
  } else {
    yetkiGerekli(b, 'satir.ekle');
  }

  const parca = await satirBol(c, s, g.miktar ?? s.miktar, b);
  const onceki = satirOzeti(parca);
  parca.iptal = true;
  parca.iptal_sebebi = g.sebep?.trim() || 'Gönderilmeden silindi';
  await satirKaydet(c, parca);
  await olayYaz(c, b, {
    adisyon_id: a.id,
    olay_tipi: gonderildi ? 'satir_iptal' : 'satir_silindi',
    onceki,
    sonraki: satirOzeti(parca),
    sebep: parca.iptal_sebebi,
    onaylayan_id: onaylayan,
  });
  await odenenAltinaDusmesin(c, a.id);
  return { adisyon_id: a.id, fisler: gonderildi ? await fisOlustur(c, a.id, [parca], true) : [] };
}

export async function ikramYap(
  c: C,
  b: Baglam,
  adisyonId: string,
  satirId: string,
  g: HassasIslemGirdisi,
): Promise<IslemSonucu> {
  const a = await acikAdisyonKilitle(c, adisyonId);
  const s = await satirKilitle(c, a.id, satirId);
  if (s.iptal || s.ikram) throw cakisma('Bu satıra ikram yapılamaz');
  if (s.odeme_id) throw cakisma('Ödemesi alınmış satıra ikram yapılamaz');
  if (!g.sebep?.trim()) throw gecersiz('İkram sebebi seçilmeli');
  const onaylayan = await yetkiVeyaOnay(c, b, 'ikram', g.onay);

  const parca = await satirBol(c, s, g.miktar ?? s.miktar, b);
  const onceki = satirOzeti(parca);
  parca.ikram = true;
  parca.ikram_sebebi = g.sebep.trim();
  await satirKaydet(c, parca);
  await olayYaz(c, b, {
    adisyon_id: a.id,
    olay_tipi: 'ikram',
    onceki,
    sonraki: satirOzeti(parca),
    sebep: parca.ikram_sebebi,
    onaylayan_id: onaylayan,
  });
  await odenenAltinaDusmesin(c, a.id);
  return { adisyon_id: a.id, fisler: [] };
}

export interface IndirimGirdisi {
  satir_idleri?: string[];
  yuzde?: number;
  tutar?: number;
  sebep?: string;
  onay?: OnayGirdisi;
}

/**
 * İndirim her zaman satırlara uygulanır (hesap geneli indirim satırlara orantılı dağıtılır),
 * böylece her satırın KDV'si doğru kalır. Yüzde 0 veya tutar 0 verilirse indirim kaldırılır.
 */
export async function indirimUygula(c: C, b: Baglam, adisyonId: string, g: IndirimGirdisi): Promise<IslemSonucu> {
  const a = await acikAdisyonKilitle(c, adisyonId);
  if ((g.yuzde == null) === (g.tutar == null)) throw gecersiz('Yüzde veya tutar girilmeli');
  if (g.yuzde != null && !(g.yuzde >= 0 && g.yuzde <= 100)) throw gecersiz('Yüzde 0-100 arasında olmalı');
  if (g.tutar != null && !(Number.isInteger(g.tutar) && g.tutar >= 0)) throw gecersiz('Geçersiz tutar');
  if (!g.sebep?.trim()) throw gecersiz('İndirim sebebi girilmeli');
  const onaylayan = await yetkiVeyaOnay(c, b, 'indirim', g.onay);

  const satirlar = (
    await c.query<SatirKaydi>(
      `SELECT * FROM adisyon_satirlari WHERE adisyon_id = $1 AND NOT iptal AND NOT ikram AND odeme_id IS NULL
         AND deleted_at IS NULL ${g.satir_idleri?.length ? 'AND id = ANY($2)' : ''}
       ORDER BY id FOR UPDATE`,
      g.satir_idleri?.length ? [a.id, g.satir_idleri] : [a.id],
    )
  ).rows;
  if (satirlar.length === 0) throw gecersiz('İndirim uygulanacak satır yok');

  const onceki = satirlar.map(satirOzeti);
  const brutToplam = satirlar.reduce((t, s) => t + s.brut_tutar, 0);
  if (g.yuzde != null) {
    for (const s of satirlar) s.indirim_tutari = Math.round((s.brut_tutar * g.yuzde) / 100);
  } else {
    if (g.tutar! > brutToplam) throw gecersiz('İndirim tutarı hesaptan büyük olamaz');
    const paylar = oranlaDagit(g.tutar!, satirlar.map((s) => s.brut_tutar));
    satirlar.forEach((s, i) => (s.indirim_tutari = paylar[i]));
  }
  for (const s of satirlar) await satirKaydet(c, s);
  await olayYaz(c, b, {
    adisyon_id: a.id,
    olay_tipi: 'indirim',
    onceki,
    sonraki: { yuzde: g.yuzde ?? null, tutar: g.tutar ?? null, satirlar: satirlar.map(satirOzeti) },
    sebep: g.sebep.trim(),
    onaylayan_id: onaylayan,
  });
  await odenenAltinaDusmesin(c, a.id);
  return { adisyon_id: a.id, fisler: [] };
}

// ---------------------------------------------------------------------------
// Masa işlemleri
// ---------------------------------------------------------------------------

export async function masaTasi(c: C, b: Baglam, adisyonId: string, hedefMasaId: string): Promise<IslemSonucu> {
  yetkiGerekli(b, 'masa.tasi');
  const a = await acikAdisyonKilitle(c, adisyonId);
  if (a.masa_id === hedefMasaId) throw gecersiz('Adisyon zaten bu masada');
  const hedef = await tekSatir(c, `SELECT id, ad FROM masalar WHERE id = $1 AND deleted_at IS NULL`, [hedefMasaId]);
  if (!hedef) throw bulunamadi('Masa bulunamadı');
  const dolu = await tekSatir(
    c,
    `SELECT id FROM adisyonlar WHERE masa_id = $1 AND durum = ANY($2) FOR UPDATE`,
    [hedefMasaId, ACIK_DURUMLAR],
  );
  if (dolu) throw cakisma(`${hedef.ad} dolu. Ürünleri aktarmak için "Birleştir" veya "Ürün aktar" kullanın.`);
  await c.query(`UPDATE adisyonlar SET masa_id = $2, tur = 'masa' WHERE id = $1`, [a.id, hedefMasaId]);
  await olayYaz(c, b, { adisyon_id: a.id, olay_tipi: 'masa_tasindi', onceki: { masa_id: a.masa_id }, sonraki: { masa_id: hedefMasaId } });
  return { adisyon_id: a.id, fisler: [] };
}

/** Kaynak adisyonun tüm satır ve ödemelerini hedef adisyona taşır; kaynak "birleştirildi" olarak kapanır. */
export async function birlestir(c: C, b: Baglam, kaynakId: string, hedefId: string): Promise<IslemSonucu> {
  yetkiGerekli(b, 'masa.tasi');
  if (kaynakId === hedefId) throw gecersiz('Aynı adisyon');
  // Kilit sırası sabit olsun ki iki cihaz ters yönde birleştirirken kilitlenme olmasın
  const [ilk, ikinci] = [kaynakId, hedefId].sort();
  await acikAdisyonKilitle(c, ilk);
  await acikAdisyonKilitle(c, ikinci);
  const tasinan = await c.query(`UPDATE adisyon_satirlari SET adisyon_id = $2 WHERE adisyon_id = $1 RETURNING id`, [kaynakId, hedefId]);
  await c.query(`UPDATE odemeler SET adisyon_id = $2 WHERE adisyon_id = $1`, [kaynakId, hedefId]);
  await c.query(
    `UPDATE adisyonlar SET durum = 'birlestirildi', kapanis_zamani = now(), birlestirildigi_adisyon_id = $2 WHERE id = $1`,
    [kaynakId, hedefId],
  );
  await c.query(`UPDATE adisyonlar SET durum = 'acik' WHERE id = $1`, [hedefId]);
  const kayit = { kaynak: kaynakId, hedef: hedefId, satir_sayisi: tasinan.rowCount };
  await olayYaz(c, b, { adisyon_id: kaynakId, olay_tipi: 'birlestirildi', sonraki: kayit });
  await olayYaz(c, b, { adisyon_id: hedefId, olay_tipi: 'birlestirme_alindi', sonraki: kayit });
  return { adisyon_id: hedefId, diger_adisyon_id: kaynakId, fisler: [] };
}

export interface AktarGirdisi {
  satirlar: { satir_id: string; miktar?: number }[];
  hedef_masa_id: string;
}

/** Seçilen ürünleri başka bir masaya aktarır; hedef masa boşsa yeni adisyon açılır. */
export async function urunAktar(c: C, b: Baglam, kaynakId: string, g: AktarGirdisi): Promise<IslemSonucu> {
  yetkiGerekli(b, 'masa.tasi');
  if (g.satirlar.length === 0) throw gecersiz('Aktarılacak ürün seçilmedi');
  const kaynak = await acikAdisyonKilitle(c, kaynakId);
  if (kaynak.masa_id === g.hedef_masa_id) throw gecersiz('Ürünler zaten bu masada');

  let hedef = await tekSatir<{ id: string }>(
    c,
    `SELECT id FROM adisyonlar WHERE masa_id = $1 AND durum = ANY($2)`,
    [g.hedef_masa_id, ACIK_DURUMLAR],
  );
  if (!hedef) {
    const acilan = await adisyonAc(c, b, { tur: 'masa', masa_id: g.hedef_masa_id });
    hedef = { id: acilan.adisyon_id };
  }
  await acikAdisyonKilitle(c, hedef.id);

  const tasinan: SatirKaydi[] = [];
  for (const k of g.satirlar) {
    const s = await satirKilitle(c, kaynak.id, k.satir_id);
    if (s.iptal) throw cakisma(`${s.urun_adi} iptal edilmiş`);
    if (s.odeme_id) throw cakisma(`${s.urun_adi} için ödeme alınmış`);
    const parca = await satirBol(c, s, k.miktar ?? s.miktar, b);
    parca.adisyon_id = hedef.id;
    await satirKaydet(c, parca);
    tasinan.push(parca);
  }
  const kayit = { kaynak: kaynak.id, hedef: hedef.id, satirlar: tasinan.map(satirOzeti) };
  await olayYaz(c, b, { adisyon_id: kaynak.id, olay_tipi: 'urun_aktarildi', sonraki: kayit });
  await olayYaz(c, b, { adisyon_id: hedef.id, olay_tipi: 'urun_alindi', sonraki: kayit });
  await c.query(`UPDATE adisyonlar SET durum = 'acik' WHERE id = $1`, [hedef.id]);
  await odenenAltinaDusmesin(c, kaynak.id);

  // Kaynakta hiçbir şey kalmadıysa masayı boşalt
  const t = await toplamlar(c, kaynak.id);
  if (t.aktif_satir === 0 && t.odenen === 0) {
    await c.query(`UPDATE adisyonlar SET durum = 'iptal', kapanis_zamani = now() WHERE id = $1`, [kaynak.id]);
    await olayYaz(c, b, { adisyon_id: kaynak.id, olay_tipi: 'bos_kapatildi' });
  }
  return { adisyon_id: kaynak.id, diger_adisyon_id: hedef.id, fisler: [] };
}

export async function hesapIste(c: C, b: Baglam, adisyonId: string): Promise<IslemSonucu> {
  yetkiGerekli(b, 'satir.ekle');
  const a = await acikAdisyonKilitle(c, adisyonId);
  await c.query(`UPDATE adisyonlar SET durum = 'hesap_istendi' WHERE id = $1`, [a.id]);
  await olayYaz(c, b, { adisyon_id: a.id, olay_tipi: 'hesap_istendi' });
  return { adisyon_id: a.id, fisler: [] };
}

export async function kisiSayisiDegistir(c: C, b: Baglam, adisyonId: string, kisi: number | null, musteri?: string | null) {
  yetkiGerekli(b, 'satir.ekle');
  const a = await acikAdisyonKilitle(c, adisyonId);
  const once = await tekSatir(c, `SELECT kisi_sayisi, musteri_adi FROM adisyonlar WHERE id = $1`, [a.id]);
  await c.query(`UPDATE adisyonlar SET kisi_sayisi = $2, musteri_adi = $3 WHERE id = $1`, [
    a.id,
    kisi,
    musteri === undefined ? once.musteri_adi : musteri?.trim() || null,
  ]);
  await olayYaz(c, b, {
    adisyon_id: a.id,
    olay_tipi: 'bilgi_degisti',
    onceki: once,
    sonraki: { kisi_sayisi: kisi, musteri_adi: musteri },
  });
  return { adisyon_id: a.id, fisler: [] };
}

// ---------------------------------------------------------------------------
// Ödeme ve kapanış
// ---------------------------------------------------------------------------

export interface OdemeGirdisi {
  yontem: OdemeYontemi;
  /** Hesaba sayılacak tutar. Verilmezse kalan tutarın tamamı veya seçilen ürünlerin toplamı. */
  tutar?: number;
  /** Ürün bazında ödeme: bu satırlar ödenmiş olarak işaretlenir */
  satirlar?: { satir_id: string; miktar?: number }[];
  /** Müşteriden alınan nakit (para üstü hesabı için) */
  alinan?: number;
  /** Fişin kesileceği yazar kasa POS (nakit, kart ve yemek kartında zorunlu) */
  okc_cihaz_id?: string | null;
}

const OKC_CIHAZ_SQL = `SELECT id, ad, sicil_no, ip, port, surucu, kdv_departmanlari FROM okc_cihazlari
  WHERE id = $1 AND aktif AND deleted_at IS NULL`;

export async function odemeAl(
  c: C,
  b: Baglam,
  adisyonId: string,
  g: OdemeGirdisi,
  okc?: OkcYoneticisi,
): Promise<IslemSonucu & { odeme_id: string; para_ustu: number; kapandi: boolean }> {
  yetkiGerekli(b, 'odeme.al');
  const a = await acikAdisyonKilitle(c, adisyonId);
  const vardiya = await aktifVardiya(c);
  if (!vardiya) throw cakisma('Açık vardiya yok. Ödeme almak için önce kasada vardiya açılmalı.');

  // Ödeme alınırken mutfağa gönderilmemiş ürünler de gönderilir (gel-al satışlarda olduğu gibi)
  const fisler = await bekleyenleriGonder(c, b, a.id);

  const t = await toplamlar(c, a.id);
  if (t.kalan <= 0) throw cakisma('Bu hesabın ödenecek tutarı kalmadı');

  const odemeId = yeniId();
  let secilenToplam: number | null = null;
  const secilenSatirlar: SatirKaydi[] = [];
  if (g.satirlar?.length) {
    for (const k of g.satirlar) {
      const s = await satirKilitle(c, a.id, k.satir_id);
      if (s.iptal) throw cakisma(`${s.urun_adi} iptal edilmiş`);
      if (s.odeme_id) throw cakisma(`${s.urun_adi} zaten ödenmiş`);
      secilenSatirlar.push(await satirBol(c, s, k.miktar ?? s.miktar, b));
    }
    secilenToplam = secilenSatirlar.reduce((x, s) => x + s.tutar, 0);
    if (secilenToplam === 0) throw gecersiz('Seçilen ürünlerin ödenecek tutarı yok');
  }

  const tutar = g.tutar ?? Math.min(secilenToplam ?? t.kalan, t.kalan);
  if (!Number.isInteger(tutar) || tutar <= 0) throw gecersiz('Geçersiz tutar');
  if (tutar > t.kalan) throw gecersiz('Tutar kalan hesaptan büyük olamaz');

  let alinan: number | null = null;
  let paraUstu = 0;
  if (g.alinan != null) {
    if (g.yontem !== 'nakit') throw gecersiz('Para üstü yalnızca nakit ödemede hesaplanır');
    if (!Number.isInteger(g.alinan) || g.alinan < tutar) throw gecersiz('Alınan tutar ödemeden az olamaz');
    alinan = g.alinan;
    paraUstu = g.alinan - tutar;
  }

  // Yasal zorunluluk: nakit, kart ve yemek kartı ödemeleri yazar kasa POS'tan fişlenir.
  // Henüz hiç cihaz tanımlanmamışsa (kurulum öncesi) ödeme cihazsız kaydedilir.
  let cihaz: OkcCihazKaydi | null = null;
  let fis: { fisNo: string; zNo: string; bankaOnayKodu: string | null } | null = null;
  if (okc && (OKC_YONTEMLERI as readonly string[]).includes(g.yontem)) {
    const tanimli = await tekSatir(c, `SELECT COUNT(*)::int AS n FROM okc_cihazlari WHERE aktif AND deleted_at IS NULL`);
    if (tanimli.n > 0) {
      if (!g.okc_cihaz_id) throw gecersiz('Yazar kasa POS seçilmeli');
      cihaz = await tekSatir<OkcCihazKaydi>(c, OKC_CIHAZ_SQL, [g.okc_cihaz_id]);
      if (!cihaz) throw bulunamadi('Yazar kasa POS bulunamadı');
      const satirlar = (
        await c.query(
          `SELECT s.urun_adi, s.miktar, s.tutar, s.kdv_orani, u.okc_departman
           FROM adisyon_satirlari s JOIN urunler u ON u.id = s.urun_id
           WHERE s.adisyon_id = $1 AND NOT s.iptal AND s.tutar > 0 AND s.deleted_at IS NULL ORDER BY s.created_at, s.id`,
          [a.id],
        )
      ).rows;
      const departmanlar = cihaz.kdv_departmanlari;
      fis = await okc.satis(
        cihaz,
        {
          adisyonNo: a.no,
          satirlar: satirlar.map((s) => ({
            ad: s.urun_adi,
            miktar: Number(s.miktar),
            tutar: s.tutar,
            kdvOrani: s.kdv_orani,
            // Ürüne özel departman tanımlıysa o, yoksa cihazın KDV oranı eşleşmesi
            departman: s.okc_departman ?? departmanlar[String(s.kdv_orani)] ?? 1,
          })),
          odeme: { yontem: g.yontem as (typeof OKC_YONTEMLERI)[number], tutar },
          fisiKapat: t.kalan - tutar === 0,
        },
        { adisyonId: a.id, odemeId, personelId: b.personel.id },
      );
    }
  }

  await c.query(
    `INSERT INTO odemeler (id, adisyon_id, vardiya_id, personel_id, yontem, tutar, alinan, para_ustu, created_by, device_id,
                           okc_cihaz_id, okc_cihaz_sicil, okc_fis_no, z_no, banka_onay_kodu)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$4,$9,$10,$11,$12,$13,$14)`,
    [odemeId, a.id, vardiya.id, b.personel.id, g.yontem, tutar, alinan, paraUstu, b.cihazId,
      cihaz?.id ?? null, cihaz?.sicil_no ?? null, fis?.fisNo ?? null, fis?.zNo ?? null, fis?.bankaOnayKodu ?? null],
  );
  for (const s of secilenSatirlar) {
    s.odeme_id = odemeId;
    await satirKaydet(c, s);
  }
  await olayYaz(c, b, {
    adisyon_id: a.id,
    olay_tipi: 'odeme_alindi',
    sonraki: {
      odeme_id: odemeId, yontem: g.yontem, tutar, alinan, para_ustu: paraUstu, satirlar: secilenSatirlar.map(satirOzeti),
      okc_cihaz_id: cihaz?.id ?? null, okc_fis_no: fis?.fisNo ?? null, z_no: fis?.zNo ?? null,
    },
  });

  const kapandi = t.kalan - tutar === 0;
  if (kapandi) await adisyonuKapat(c, b, a.id, vardiya.id);
  return { adisyon_id: a.id, fisler, odeme_id: odemeId, para_ustu: paraUstu, kapandi };
}

async function adisyonuKapat(c: C, b: Baglam, adisyonId: string, vardiyaId: string) {
  // Ödemesi tutar üzerinden alınan (ürün seçilmeden) satırlar son ödemeye bağlanmaz; adisyon bütün olarak kapanır.
  await c.query(`UPDATE adisyonlar SET durum = 'kapali', kapanis_zamani = now(), vardiya_id = $2 WHERE id = $1`, [
    adisyonId,
    vardiyaId,
  ]);
  await olayYaz(c, b, { adisyon_id: adisyonId, olay_tipi: 'adisyon_kapandi', sonraki: await toplamlar(c, adisyonId) });
}

/**
 * Ödenecek tutarı olmayan adisyonu kapatır: hiç ürün kalmadıysa iptal edilir,
 * tamamı ikram ise vardiyaya bağlanarak kapanır.
 */
export async function sifirAdisyonuKapat(c: C, b: Baglam, adisyonId: string): Promise<IslemSonucu> {
  yetkiGerekli(b, 'satir.ekle');
  const a = await acikAdisyonKilitle(c, adisyonId);
  const t = await toplamlar(c, a.id);
  if (t.kalan !== 0) throw cakisma('Hesapta ödenmemiş tutar var');
  if (t.aktif_satir === 0 && t.odenen === 0) {
    await c.query(`UPDATE adisyonlar SET durum = 'iptal', kapanis_zamani = now() WHERE id = $1`, [a.id]);
    await olayYaz(c, b, { adisyon_id: a.id, olay_tipi: 'bos_kapatildi' });
    return { adisyon_id: a.id, fisler: [] };
  }
  const vardiya = await aktifVardiya(c);
  if (!vardiya) throw cakisma('Açık vardiya yok');
  const fisler = await bekleyenleriGonder(c, b, a.id);
  await adisyonuKapat(c, b, a.id, vardiya.id);
  return { adisyon_id: a.id, fisler };
}

export async function odemeIptal(
  c: C,
  b: Baglam,
  adisyonId: string,
  odemeId: string,
  g: { sebep?: string; onay?: OnayGirdisi },
  okc?: OkcYoneticisi,
): Promise<IslemSonucu> {
  const a = await adisyonKilitle(c, adisyonId);
  if (!g.sebep?.trim()) throw gecersiz('İptal sebebi girilmeli');
  const onaylayan = await yetkiVeyaOnay(c, b, 'odeme.iptal', g.onay);
  const o = await tekSatir(
    c,
    `SELECT id, tutar, yontem, iptal, vardiya_id, okc_cihaz_id, okc_fis_no, z_no FROM odemeler
     WHERE id = $1 AND adisyon_id = $2 FOR UPDATE`,
    [odemeId, a.id],
  );
  if (!o) throw bulunamadi('Ödeme bulunamadı');
  if (o.iptal) throw cakisma('Ödeme zaten iptal edilmiş');
  const vardiya = await aktifVardiya(c);
  if (!vardiya || vardiya.id !== o.vardiya_id) throw cakisma('Yalnızca açık vardiyadaki ödemeler iptal edilebilir');

  if (a.durum === 'kapali') {
    // Kapanmış hesabı yeniden aç; masa bu arada başka bir adisyonla dolduysa izin verme
    if (a.masa_id) {
      const dolu = await tekSatir(c, `SELECT id FROM adisyonlar WHERE masa_id = $1 AND durum = ANY($2)`, [a.masa_id, ACIK_DURUMLAR]);
      if (dolu) throw cakisma('Masada yeni bir adisyon açılmış; ödeme iptal edilemez');
    }
    await c.query(`UPDATE adisyonlar SET durum = 'acik', kapanis_zamani = NULL WHERE id = $1`, [a.id]);
  } else if (!ACIK_DURUMLAR.includes(a.durum)) {
    throw cakisma('Bu adisyonun ödemesi iptal edilemez');
  }
  if (o.okc_cihaz_id && o.okc_fis_no) {
    // Fiş yazar kasada da iptal edilmeli (kartta banka işlemi de geri alınır)
    if (!okc) throw cakisma('Yazar kasa bağlantısı yok; fişli ödeme iptal edilemez');
    const cihaz = await tekSatir<OkcCihazKaydi>(
      c,
      `SELECT id, ad, sicil_no, ip, port, surucu, kdv_departmanlari FROM okc_cihazlari WHERE id = $1`,
      [o.okc_cihaz_id],
    );
    if (!cihaz) throw bulunamadi('Ödemenin yazar kasa POS kaydı bulunamadı');
    await okc.iptal(
      cihaz,
      { fisNo: o.okc_fis_no, zNo: o.z_no, yontem: o.yontem, tutar: o.tutar },
      { adisyonId: a.id, odemeId: o.id, personelId: b.personel.id },
    );
  }
  await c.query(`UPDATE odemeler SET iptal = true, iptal_sebebi = $2 WHERE id = $1`, [o.id, g.sebep.trim()]);
  await c.query(`UPDATE adisyon_satirlari SET odeme_id = NULL WHERE odeme_id = $1`, [o.id]);
  await olayYaz(c, b, {
    adisyon_id: a.id,
    olay_tipi: 'odeme_iptal',
    onceki: { odeme_id: o.id, tutar: o.tutar, yontem: o.yontem },
    sebep: g.sebep.trim(),
    onaylayan_id: onaylayan,
  });
  return { adisyon_id: a.id, fisler: [] };
}

// ---------------------------------------------------------------------------
// Okuma
// ---------------------------------------------------------------------------

export async function adisyonDetayi(c: pg.Pool | pg.PoolClient, id: string): Promise<AdisyonDetayi> {
  const a = await tekSatir(
    c,
    `SELECT a.id, a.no, a.tur, a.durum, a.masa_id, m.ad AS masa_adi, a.garson_id, p.ad AS garson_adi, a.kisi_sayisi,
            a.musteri_adi, a.acilis_zamani, a.kapanis_zamani
     FROM adisyonlar a LEFT JOIN masalar m ON m.id = a.masa_id JOIN personel p ON p.id = a.garson_id
     WHERE a.id = $1 AND a.deleted_at IS NULL`,
    [id],
  );
  if (!a) throw bulunamadi('Adisyon bulunamadı');
  const satirlar = (
    await c.query(
      `SELECT s.*, p.ad AS ekleyen_adi,
         COALESCE((SELECT json_agg(json_build_object('ad', ss.ad, 'ek_fiyat', ss.ek_fiyat) ORDER BY ss.ad)
                   FROM satir_secenekleri ss WHERE ss.satir_id = s.id), '[]') AS secenekler
       FROM adisyon_satirlari s LEFT JOIN personel p ON p.id = s.created_by
       WHERE s.adisyon_id = $1 AND s.deleted_at IS NULL ORDER BY s.created_at, s.id`,
      [id],
    )
  ).rows;
  const odemeler = (
    await c.query(
      `SELECT o.id, o.tutar, o.yontem, o.alinan, o.para_ustu, o.iptal, o.created_at, p.ad AS personel_adi,
              k.ad AS okc_cihaz_adi, o.okc_fis_no, o.z_no
       FROM odemeler o JOIN personel p ON p.id = o.personel_id LEFT JOIN okc_cihazlari k ON k.id = o.okc_cihaz_id
       WHERE o.adisyon_id = $1 ORDER BY o.created_at`,
      [id],
    )
  ).rows;
  const t = await toplamlar(c, id);
  const kdv = new Map<number, { oran: number; matrah: number; kdv: number }>();
  for (const s of satirlar) {
    if (s.iptal) continue;
    const k = kdv.get(s.kdv_orani) ?? { oran: s.kdv_orani, matrah: 0, kdv: 0 };
    k.kdv += s.kdv_tutari;
    k.matrah += s.tutar - s.kdv_tutari;
    kdv.set(s.kdv_orani, k);
  }
  return {
    ...a,
    satirlar: satirlar.map((s) => ({
      id: s.id,
      urun_id: s.urun_id,
      urun_adi: s.urun_adi,
      miktar: s.miktar,
      birim_fiyat: s.birim_fiyat,
      secenek_toplami: s.secenek_toplami,
      brut_tutar: s.brut_tutar,
      indirim_tutari: s.indirim_tutari,
      tutar: s.tutar,
      kdv_orani: s.kdv_orani,
      kdv_tutari: s.kdv_tutari,
      ikram: s.ikram,
      iptal: s.iptal,
      iptal_sebebi: s.iptal_sebebi,
      not: s.notu,
      koltuk_no: s.koltuk_no,
      gonderildi: s.mutfaga_gonderim_zamani !== null,
      mutfak_durumu: s.mutfak_durumu,
      odendi: s.odeme_id !== null,
      secenekler: s.secenekler,
      ekleyen_adi: s.ekleyen_adi,
      created_at: s.created_at,
    })),
    odemeler,
    toplam: t.toplam,
    indirim: t.indirim,
    odenen: t.odenen,
    kalan: t.kalan,
    kdv_dokumu: [...kdv.values()].sort((x, y) => x.oran - y.oran),
  };
}

export async function adisyonOlaylari(c: pg.Pool, id: string) {
  return (
    await c.query(
      `SELECT o.id, o.olay_tipi, o.onceki, o.sonraki, o.sebep, o.zaman, p.ad AS personel_adi, op.ad AS onaylayan_adi, o.cihaz_id
       FROM siparis_olaylari o LEFT JOIN personel p ON p.id = o.personel_id LEFT JOIN personel op ON op.id = o.onaylayan_id
       WHERE o.adisyon_id = $1 ORDER BY o.zaman, o.id`,
      [id],
    )
  ).rows;
}

export { IsHatasi };

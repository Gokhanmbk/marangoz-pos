import type pg from 'pg';
import type { FisGirdisi, PosAktarimSonucu, PosVardiyasi } from '@marangoz/shared';
import { tl } from '@marangoz/shared';
import { type Db, islem, tekSatir } from '../db';
import { IsHatasi, bulunamadi, cakisma } from '../hatalar';
import { type Baglam, SISTEM, yetkiGerekli } from '../baglam';
import { yerelTarih } from '../tarih';
import { ayarlariOku } from './ayarlar';
import { fisOlustur, fisOnayla } from './defter';

/**
 * POS gün sonu aktarımı. POS veritabanı yalnızca okunur; her kapanmış vardiya en çok üç fiş üretir:
 *  - satis: tahsilatlar (kasa, kart, yemek kartı, banka, cari) / satışlar (600) ve hesaplanan KDV (391)
 *  - kasa:  vardiyadaki masraf, avans, bankaya yatırma ve para girişleri
 *  - sayim: gün sonu kasa sayım farkı
 */

export const ODEME_HESAPLARI: Record<string, { kod: string; ad: string }> = {
  nakit: { kod: '100.01', ad: 'Nakit tahsilat' },
  kart: { kod: '108.01', ad: 'Kredi kartı tahsilatı' },
  yemek_karti: { kod: '127.01', ad: 'Yemek kartı tahsilatı' },
  havale: { kod: '102.01', ad: 'Havale/EFT tahsilatı' },
  cari: { kod: '120.01', ad: 'Cari (veresiye) satış' },
};

const KASA_HAREKETLERI: Record<string, { borc: string; alacak: string; ad: string }> = {
  masraf: { borc: '770.08', alacak: '100.01', ad: 'Kasadan masraf' },
  avans: { borc: '196.01', alacak: '100.01', ad: 'Personel avansı' },
  bankaya_yatirma: { borc: '102.01', alacak: '100.01', ad: 'Bankaya yatırılan' },
  para_girisi: { borc: '100.01', alacak: '331.01', ad: 'Kasaya para girişi' },
};

const oranEki = (oran: number) => String(oran).padStart(2, '0');

function posHatasi(e: unknown): never {
  if (e instanceof IsHatasi) throw e;
  throw new IsHatasi(503, 'POS veritabanına ulaşılamıyor. POS sunucusunun açık olduğunu ve bağlantı ayarını kontrol edin.', 'POS_ULASILAMIYOR');
}

async function posSorgu<T = any>(pos: Db, sql: string, p: unknown[] = []): Promise<T[]> {
  try {
    return (await pos.query(sql, p)).rows;
  } catch (e) {
    posHatasi(e);
  }
}

const VARDIYA_OZET_SQL = `SELECT v.id AS vardiya_id, v.acilis_zamani, v.kapanis_zamani, p.ad AS acan_adi, COALESCE(v.fark, 0)::int AS kasa_farki,
  COALESCE((SELECT SUM(s.tutar) FROM adisyon_satirlari s JOIN adisyonlar a ON a.id = s.adisyon_id
            WHERE a.vardiya_id = v.id AND a.durum = 'kapali' AND NOT s.iptal AND s.deleted_at IS NULL), 0)::int AS ciro,
  COALESCE((SELECT SUM(o.tutar) FROM odemeler o WHERE o.vardiya_id = v.id AND NOT o.iptal AND o.deleted_at IS NULL), 0)::int AS tahsilat
  FROM vardiyalar v JOIN personel p ON p.id = v.acan_personel_id
  WHERE v.durum = 'kapali' AND v.deleted_at IS NULL`;

async function aktarilanFisler(c: pg.Pool | pg.PoolClient, vardiyaIdleri: string[]) {
  const r = await c.query(
    `SELECT id, kaynak_ref, kaynak_alt, durum, yevmiye_no FROM fisler
     WHERE kaynak = 'pos' AND kaynak_ref = ANY($1) AND durum <> 'reddedildi' ORDER BY created_at`,
    [vardiyaIdleri],
  );
  const harita = new Map<string, PosVardiyasi['fisler']>();
  for (const f of r.rows) {
    if (!harita.has(f.kaynak_ref)) harita.set(f.kaynak_ref, []);
    harita.get(f.kaynak_ref)!.push({ id: f.id, kaynak_alt: f.kaynak_alt, durum: f.durum, yevmiye_no: f.yevmiye_no });
  }
  return harita;
}

/** POS'taki kapanmış vardiyalar, en yenisi önce, muhasebeye aktarılıp aktarılmadığıyla */
export async function posVardiyalari(pos: Db, db: Db, limit = 60): Promise<PosVardiyasi[]> {
  const v = await posSorgu(pos, `${VARDIYA_OZET_SQL} ORDER BY v.kapanis_zamani DESC LIMIT $1`, [limit]);
  const harita = await aktarilanFisler(db, v.map((x) => x.vardiya_id));
  return v.map((x) => ({ ...x, fisler: harita.get(x.vardiya_id) ?? [], aktarildi: harita.has(x.vardiya_id) }));
}

export async function aktarilmamisVardiyalar(pos: Db, db: Db): Promise<string[]> {
  const v = await posSorgu(pos, `SELECT id FROM vardiyalar WHERE durum = 'kapali' AND deleted_at IS NULL ORDER BY kapanis_zamani`);
  const ids = v.map((x) => x.id);
  const harita = await aktarilanFisler(db, ids);
  return ids.filter((id) => !harita.has(id));
}

interface VardiyaVerisi {
  vardiya: { id: string; acilis_zamani: Date; kapanis_zamani: Date; acan_adi: string; fark: number | null };
  kdv: Array<{ oran: number; matrah: number; kdv: number }>;
  odemeler: Array<{ yontem: string; tutar: number; adet: number }>;
  hareketler: Array<{ id: string; tur: string; tutar: number; aciklama: string; belge_no: string | null }>;
}

async function vardiyaVerisi(pos: Db, vardiyaId: string): Promise<VardiyaVerisi> {
  const [vardiya] = await posSorgu(
    pos,
    `SELECT v.id, v.durum, v.acilis_zamani, v.kapanis_zamani, v.fark, p.ad AS acan_adi
     FROM vardiyalar v JOIN personel p ON p.id = v.acan_personel_id WHERE v.id = $1 AND v.deleted_at IS NULL`,
    [vardiyaId],
  );
  if (!vardiya) throw bulunamadi('POS vardiyası bulunamadı');
  if (vardiya.durum !== 'kapali') throw cakisma('Vardiya henüz kapanmamış; gün sonu yapıldıktan sonra aktarılır');
  const [kdv, odemeler, hareketler] = await Promise.all([
    posSorgu(
      pos,
      `SELECT s.kdv_orani AS oran, SUM(s.tutar - s.kdv_tutari)::int AS matrah, SUM(s.kdv_tutari)::int AS kdv
       FROM adisyon_satirlari s JOIN adisyonlar a ON a.id = s.adisyon_id
       WHERE a.vardiya_id = $1 AND a.durum = 'kapali' AND NOT s.iptal AND s.deleted_at IS NULL AND s.tutar > 0
       GROUP BY s.kdv_orani ORDER BY s.kdv_orani`,
      [vardiyaId],
    ),
    posSorgu(
      pos,
      `SELECT yontem, SUM(tutar)::int AS tutar, COUNT(*)::int AS adet FROM odemeler
       WHERE vardiya_id = $1 AND NOT iptal AND deleted_at IS NULL GROUP BY yontem ORDER BY yontem`,
      [vardiyaId],
    ),
    posSorgu(
      pos,
      `SELECT id, tur, tutar, aciklama, belge_no FROM kasa_hareketleri WHERE vardiya_id = $1 AND deleted_at IS NULL ORDER BY created_at`,
      [vardiyaId],
    ),
  ]);
  return { vardiya, kdv, odemeler, hareketler };
}

function satisFisi(v: VardiyaVerisi, tarih: string, gunAdi: string, banka: string): { fis: FisGirdisi; gerekce: string; inceleme: string | null } | null {
  const satirlar: FisGirdisi['satirlar'] = [];
  for (const o of v.odemeler) {
    const t = ODEME_HESAPLARI[o.yontem];
    if (!t) throw new Error(`Bilinmeyen ödeme yöntemi: ${o.yontem}`);
    const h = o.yontem === 'havale' ? { ...t, kod: banka } : t;
    if (o.tutar > 0) satirlar.push({ hesap_kodu: h.kod, aciklama: `${h.ad} (${o.adet} ödeme)`, borc: o.tutar, alacak: 0 });
  }
  for (const k of v.kdv) {
    if (k.matrah > 0) satirlar.push({ hesap_kodu: `600.${oranEki(k.oran)}`, aciklama: `%${k.oran} KDV'li satışlar matrahı`, borc: 0, alacak: k.matrah });
    if (k.kdv > 0) satirlar.push({ hesap_kodu: `391.${oranEki(k.oran)}`, aciklama: `%${k.oran} hesaplanan KDV`, borc: 0, alacak: k.kdv });
  }
  if (!satirlar.length) return null;
  const tahsilat = v.odemeler.reduce((a, o) => a + o.tutar, 0);
  const satis = v.kdv.reduce((a, k) => a + k.matrah + k.kdv, 0);
  const fark = tahsilat - satis;
  let inceleme: string | null = null;
  if (fark > 0) {
    satirlar.push({ hesap_kodu: '397.02', aciklama: 'Tahsilat satıştan fazla (incelenecek)', borc: 0, alacak: fark });
    inceleme = `Tahsilat (${tl(tahsilat)}) satıştan (${tl(satis)}) ${tl(fark)} fazla. Fark 397.02 hesabına geçici olarak yazıldı.`;
  } else if (fark < 0) {
    satirlar.push({ hesap_kodu: '197.02', aciklama: 'Tahsilat satıştan az (incelenecek)', borc: -fark, alacak: 0 });
    inceleme = `Tahsilat (${tl(tahsilat)}) satıştan (${tl(satis)}) ${tl(-fark)} az. Fark 197.02 hesabına geçici olarak yazıldı.`;
  }
  const gerekce = [
    `POS vardiyası ${gunAdi} tarihinde ${v.vardiya.acan_adi} tarafından açıldı.`,
    `Tahsilatlar ödeme türüne göre borç: ${v.odemeler.map((o) => `${ODEME_HESAPLARI[o.yontem].ad.toLowerCase()} ${tl(o.tutar)}`).join(', ') || 'yok'}.`,
    `Satışlar KDV oranına göre 600 (matrah) ve 391 (KDV) hesaplarına alacak: ${v.kdv.map((k) => `%${k.oran}: ${tl(k.matrah)} + ${tl(k.kdv)} KDV`).join(', ') || 'yok'}.`,
    'İkram ve iptal edilen ürünler satışa dahil edilmedi.',
  ].join(' ');
  return { fis: { tarih, aciklama: `POS gün sonu satışları ${gunAdi}`, belge_turu: 'POS gün sonu', satirlar }, gerekce, inceleme };
}

function kasaFisi(v: VardiyaVerisi, tarih: string, gunAdi: string, banka: string) {
  if (!v.hareketler.length) return null;
  const satirlar: FisGirdisi['satirlar'] = [];
  for (const h of v.hareketler) {
    const t = KASA_HAREKETLERI[h.tur];
    if (!t) throw new Error(`Bilinmeyen kasa hareketi: ${h.tur}`);
    const k = h.tur === 'bankaya_yatirma' ? { ...t, borc: banka } : t;
    const aciklama = `${k.ad}: ${h.aciklama}${h.belge_no ? ` (belge ${h.belge_no})` : ''}`;
    satirlar.push({ hesap_kodu: k.borc, aciklama, borc: h.tutar, alacak: 0 });
    satirlar.push({ hesap_kodu: k.alacak, aciklama, borc: 0, alacak: h.tutar });
  }
  return {
    fis: { tarih, aciklama: `POS kasa hareketleri ${gunAdi}`, belge_turu: 'POS kasa hareketi', satirlar },
    gerekce:
      'Kasa hareketleri POS’taki türüne göre kaydedildi: masraf 770.08, personel avansı 196.01, bankaya yatırma varsayılan banka hesabı, kasaya para girişi 331.01 (ortaktan) karşılığında 100.01 Kasa.',
    inceleme:
      'Masrafın faturası veya fişi varsa gider hesabını ve KDV’sini (191) belgeye göre düzeltin. Kasaya para girişinin kaynağı ortak değilse hesabı değiştirin.',
  };
}

function sayimFisi(v: VardiyaVerisi, tarih: string, gunAdi: string) {
  const fark = v.vardiya.fark ?? 0;
  if (fark === 0) return null;
  const satirlar: FisGirdisi['satirlar'] =
    fark < 0
      ? [
          { hesap_kodu: '197.01', aciklama: 'Kasa sayım noksanı', borc: -fark, alacak: 0 },
          { hesap_kodu: '100.01', aciklama: 'Kasa sayım noksanı', borc: 0, alacak: -fark },
        ]
      : [
          { hesap_kodu: '100.01', aciklama: 'Kasa sayım fazlası', borc: fark, alacak: 0 },
          { hesap_kodu: '397.01', aciklama: 'Kasa sayım fazlası', borc: 0, alacak: fark },
        ];
  return {
    fis: { tarih, aciklama: `Kasa sayım ${fark < 0 ? 'noksanı' : 'fazlası'} ${gunAdi}`, belge_turu: 'Gün sonu kasa sayımı', satirlar },
    gerekce: `Gün sonunda sayılan nakit beklenenden ${tl(Math.abs(fark))} ${fark < 0 ? 'az' : 'fazla'}.`,
    inceleme: 'Sayım farkının nedeni bulunursa (yanlış para üstü, girilmemiş masraf) ilgili hesaba aktarın.',
  };
}

function benzersizlikHatasi(e: any): never {
  if (e?.code === '23505') throw cakisma('Bu vardiya zaten aktarılmış');
  throw e;
}

/** Bir POS vardiyasını deftere aktarır. Satış fişi tahsilatla tutuyorsa ve ayar açıksa otomatik onaylanır. */
export async function vardiyaAktar(pos: Db, db: Db, b: Baglam, vardiyaId: string): Promise<PosAktarimSonucu> {
  yetkiGerekli(b, 'defter.yaz');
  const v = await vardiyaVerisi(pos, vardiyaId);
  const tarih = yerelTarih(v.vardiya.acilis_zamani);
  const gunAdi = tarih.split('-').reverse().join('.');
  return islem(db, async (c) => {
    if ((await aktarilanFisler(c, [vardiyaId])).has(vardiyaId)) throw cakisma('Bu vardiya zaten aktarılmış');
    const ayarlar = await ayarlariOku(c);
    const sonuc: PosAktarimSonucu = { vardiya_id: vardiyaId, fisler: [] };
    const parcalar = [
      ['satis', satisFisi(v, tarih, gunAdi, ayarlar.varsayilan_banka_hesabi)],
      ['kasa', kasaFisi(v, tarih, gunAdi, ayarlar.varsayilan_banka_hesabi)],
      ['sayim', sayimFisi(v, tarih, gunAdi)],
    ] as const;
    for (const [alt, p] of parcalar) {
      if (!p) continue;
      const id = await fisOlustur(c, b, p.fis, {
        kaynak: 'pos',
        kaynak_ref: vardiyaId,
        kaynak_alt: alt,
        gerekce: p.gerekce,
        inceleme_notu: p.inceleme,
        hazirlayan: 'sistem',
      }).catch(benzersizlikHatasi);
      let durum: 'taslak' | 'onayli' = 'taslak';
      if (alt === 'satis' && !p.inceleme && ayarlar.pos_otomatik_onay) {
        await fisOnayla(c, SISTEM, id);
        durum = 'onayli';
      }
      sonuc.fisler.push({ id, kaynak_alt: alt, durum, inceleme_notu: p.inceleme });
    }
    if (!sonuc.fisler.length) {
      // Satışsız ve hareketsiz vardiya: tekrar listelenmesin diye boş bir kayıt yerine yalnızca bildir
      throw cakisma('Bu vardiyada aktarılacak satış veya kasa hareketi yok');
    }
    return sonuc;
  });
}

/** Aktarılmamış tüm kapanmış vardiyaları eskiden yeniye aktarır. Boş vardiyaları atlar. */
export async function tumunuAktar(pos: Db, db: Db, b: Baglam): Promise<{ aktarilan: PosAktarimSonucu[]; atlanan: number }> {
  yetkiGerekli(b, 'defter.yaz');
  const aktarilan: PosAktarimSonucu[] = [];
  let atlanan = 0;
  for (const id of await aktarilmamisVardiyalar(pos, db)) {
    try {
      aktarilan.push(await vardiyaAktar(pos, db, b, id));
    } catch (e) {
      if (e instanceof IsHatasi && e.kod === 'CAKISMA') atlanan++;
      else throw e;
    }
  }
  return { aktarilan, atlanan };
}

export async function posBaglantisiVarMi(pos: Db): Promise<boolean> {
  try {
    await tekSatir(pos, 'SELECT 1');
    return true;
  } catch {
    return false;
  }
}

/**
 * Kasa denetimi için bir vardiyanın ayrıntısı. Yalnızca POS'tan okunur.
 * Personel adları denetim için gereklidir; başka kişisel veri gönderilmez.
 */
export async function vardiyaDenetimVerisi(pos: Db, vardiyaId: string) {
  const [vardiya] = await posSorgu(
    pos,
    `SELECT v.id, v.durum, v.acilis_zamani, v.kapanis_zamani, a.ad AS acan, k.ad AS kapatan, v.acilis_nakdi,
       v.beklenen_nakit, v.sayilan_nakit, v.fark AS kasa_farki, v.aciklama AS kapanis_aciklamasi
     FROM vardiyalar v JOIN personel a ON a.id = v.acan_personel_id LEFT JOIN personel k ON k.id = v.kapatan_personel_id
     WHERE v.id = $1`,
    [vardiyaId],
  );
  if (!vardiya) throw bulunamadi('POS vardiyası bulunamadı');
  const satirKosulu = `FROM adisyon_satirlari s JOIN adisyonlar a ON a.id = s.adisyon_id JOIN personel p ON p.id = a.garson_id
    WHERE a.vardiya_id = $1 AND s.deleted_at IS NULL`;
  const [personel, odemeler, iptalOdemeler, hareketler, olaylar, ortalama] = await Promise.all([
    posSorgu(
      pos,
      `SELECT p.ad AS personel, COUNT(DISTINCT a.id)::int AS adisyon,
         COALESCE(SUM(s.tutar) FILTER (WHERE NOT s.iptal AND a.durum = 'kapali'), 0)::int AS satis,
         COUNT(*) FILTER (WHERE s.iptal AND s.mutfaga_gonderim_zamani IS NOT NULL)::int AS iptal_adet,
         COALESCE(SUM(s.brut_tutar) FILTER (WHERE s.iptal AND s.mutfaga_gonderim_zamani IS NOT NULL), 0)::int AS iptal_tutar,
         COUNT(*) FILTER (WHERE s.ikram AND NOT s.iptal)::int AS ikram_adet,
         COALESCE(SUM(s.brut_tutar) FILTER (WHERE s.ikram AND NOT s.iptal), 0)::int AS ikram_tutar,
         COALESCE(SUM(s.indirim_tutari) FILTER (WHERE NOT s.iptal), 0)::int AS indirim_tutar
       ${satirKosulu} GROUP BY p.ad ORDER BY satis DESC`,
      [vardiyaId],
    ),
    posSorgu(pos, `SELECT yontem, COUNT(*)::int AS adet, SUM(tutar)::int AS tutar FROM odemeler WHERE vardiya_id = $1 AND NOT iptal AND deleted_at IS NULL GROUP BY yontem`, [vardiyaId]),
    posSorgu(
      pos,
      `SELECT o.yontem, o.tutar, o.iptal_sebebi, p.ad AS alan, o.created_at AS zaman FROM odemeler o JOIN personel p ON p.id = o.personel_id
       WHERE o.vardiya_id = $1 AND o.iptal ORDER BY o.created_at`,
      [vardiyaId],
    ),
    posSorgu(
      pos,
      `SELECT h.tur, h.tutar, h.aciklama, h.belge_no, p.ad AS personel, h.created_at AS zaman FROM kasa_hareketleri h JOIN personel p ON p.id = h.personel_id
       WHERE h.vardiya_id = $1 AND h.deleted_at IS NULL ORDER BY h.created_at`,
      [vardiyaId],
    ),
    posSorgu(
      pos,
      `SELECT o.olay_tipi, o.zaman, a.no AS adisyon_no, p.ad AS yapan, op.ad AS onaylayan, o.sebep, o.onceki, o.sonraki
       FROM siparis_olaylari o JOIN adisyonlar a ON a.id = o.adisyon_id
       LEFT JOIN personel p ON p.id = o.personel_id LEFT JOIN personel op ON op.id = o.onaylayan_id
       WHERE a.vardiya_id = $1 AND o.olay_tipi IN ('satir_iptal', 'ikram', 'indirim', 'odeme_iptal', 'bos_kapatildi', 'urun_aktarildi')
       ORDER BY o.zaman LIMIT 300`,
      [vardiyaId],
    ),
    posSorgu(
      pos,
      `WITH son AS (
         SELECT v.id, v.fark FROM vardiyalar v WHERE v.durum = 'kapali' AND v.id <> $1 AND v.deleted_at IS NULL
         ORDER BY v.kapanis_zamani DESC LIMIT 30),
       t AS (
         SELECT son.id, son.fark,
           COALESCE(SUM(s.tutar) FILTER (WHERE NOT s.iptal AND a.durum = 'kapali'), 0) AS satis,
           COALESCE(SUM(s.brut_tutar) FILTER (WHERE s.iptal AND s.mutfaga_gonderim_zamani IS NOT NULL), 0) AS iptal,
           COALESCE(SUM(s.brut_tutar) FILTER (WHERE s.ikram AND NOT s.iptal), 0) AS ikram,
           COALESCE(SUM(s.indirim_tutari) FILTER (WHERE NOT s.iptal), 0) AS indirim
         FROM son LEFT JOIN adisyonlar a ON a.vardiya_id = son.id LEFT JOIN adisyon_satirlari s ON s.adisyon_id = a.id AND s.deleted_at IS NULL
         GROUP BY son.id, son.fark)
       SELECT COUNT(*)::int AS vardiya_sayisi, ROUND(AVG(satis))::int AS ort_satis, ROUND(AVG(iptal))::int AS ort_iptal,
         ROUND(AVG(ikram))::int AS ort_ikram, ROUND(AVG(indirim))::int AS ort_indirim,
         ROUND(AVG(ABS(COALESCE(fark, 0))))::int AS ort_mutlak_kasa_farki FROM t`,
      [vardiyaId],
    ),
  ]);
  return { vardiya, personel, odemeler, iptal_edilen_odemeler: iptalOdemeler, kasa_hareketleri: hareketler, hassas_islemler: olaylar, son_30_vardiya_ortalamasi: ortalama[0] };
}

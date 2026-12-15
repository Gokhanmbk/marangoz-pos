import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { type Db, islem, tekSatir } from '../db';
import type { Baglam } from '../baglam';
import { IsHatasi } from '../hatalar';
import { bugun } from '../tarih';
import * as defter from '../servisler/defter';
import * as rapor from '../servisler/raporlar';
import * as pos from '../servisler/pos';
import { ayarlariOku } from '../servisler/ayarlar';

/**
 * Ajanların kullanabildiği araçlar. Hepsi programın kendi servislerini çağırır;
 * ajan veritabanına doğrudan yazamaz, yalnızca taslak fiş hazırlayabilir (onay kullanıcıdadır).
 */

export interface AracBaglami {
  db: Db;
  posDb: Db;
  b: Baglam;
  belgeId?: string | null;
  /** Bu çalışmada hazırlanan taslak fişler */
  olusanFisler: string[];
}

interface Arac<S extends z.ZodTypeAny> {
  tanim: Anthropic.Beta.BetaTool;
  sema: S;
  calistir: (x: AracBaglami, g: z.infer<S>) => Promise<unknown>;
}

function arac<S extends z.ZodTypeAny>(
  ad: string,
  aciklama: string,
  ozellikler: Record<string, unknown>,
  zorunlu: string[],
  sema: S,
  calistir: (x: AracBaglami, g: z.infer<S>) => Promise<unknown>,
): Arac<S> {
  return {
    tanim: { name: ad, description: aciklama, input_schema: { type: 'object', properties: ozellikler, required: zorunlu, additionalProperties: false } as any },
    sema,
    calistir,
  };
}

const tarih = { type: 'string', description: 'YYYY-AA-GG' };
const aralikSema = z.object({ bas: z.string(), bit: z.string() });

const bugunAraci = arac('bugun', 'Bugünün tarihi (Türkiye saati) ve işletme bilgileri.', {}, [], z.object({}).passthrough(), async (x) => {
  const a = await ayarlariOku(x.db);
  return { bugun: bugun(), isletme: a.isletme_unvani, vergi_no: a.vergi_no, vergi_dairesi: a.vergi_dairesi, varsayilan_banka_hesabi: a.varsayilan_banka_hesabi };
});

const hesapAra = arac(
  'hesap_plani_ara',
  'Hesap planında kod veya ada göre arar. Kayıt yalnızca kayit_yapilabilir=true olan (alt hesabı olmayan) hesaplara yapılır. Boş arama tüm planı döndürür.',
  { arama: { type: 'string', description: 'Ör. "kira", "191", "elektrik"' } },
  ['arama'],
  z.object({ arama: z.string() }),
  async (x, g) => {
    const a = g.arama.trim().toLocaleLowerCase('tr');
    return (await defter.hesapListesi(x.db))
      .filter((h) => h.aktif && (!a || h.kod.startsWith(a) || h.ad.toLocaleLowerCase('tr').includes(a)))
      .map((h) => ({ kod: h.kod, ad: h.ad, tur: h.tur, kayit_yapilabilir: h.kayit_yapilabilir }));
  },
);

const cariAra = arac(
  'cari_ara',
  'Cari hesaplarda (tedarikçi, müşteri) ünvan veya vergi numarasına göre arar; bakiye negatifse bizim borcumuzdur.',
  { arama: { type: 'string', description: 'Ünvanın bir parçası veya vergi no. Boşsa tüm cariler.' } },
  ['arama'],
  z.object({ arama: z.string() }),
  async (x, g) => {
    const a = g.arama.trim().toLocaleLowerCase('tr');
    return (await defter.cariListesi(x.db))
      .filter((c) => !a || c.vkn_tckn === a || c.unvan.toLocaleLowerCase('tr').includes(a))
      .slice(0, 50)
      .map(({ id, tur, unvan, vkn_tckn, vade_gun, varsayilan_hesap, bakiye, aktif }) => ({ id, tur, unvan, vkn_tckn, vade_gun, varsayilan_hesap, bakiye_kurus: bakiye, aktif }));
  },
);

const fisAra = arac(
  'fis_ara',
  'Yevmiye fişlerini arar (açıklama, belge no veya yevmiye no). Mükerrer kayıt kontrolü için de kullanın.',
  {
    arama: { type: 'string' },
    durum: { type: 'string', enum: ['taslak', 'onayli', 'reddedildi'] },
    bas: tarih,
    bit: tarih,
  },
  [],
  z.object({ arama: z.string().optional(), durum: z.enum(['taslak', 'onayli', 'reddedildi']).optional(), bas: z.string().optional(), bit: z.string().optional() }),
  async (x, g) => {
    const r = await defter.fisListesi(x.db, { arama: g.arama, durum: g.durum, baslangic: g.bas, bitis: g.bit, limit: 30 });
    return {
      toplam: r.toplam,
      fisler: r.fisler.map((f) => ({ id: f.id, yevmiye_no: f.yevmiye_no, tarih: f.tarih, aciklama: f.aciklama, durum: f.durum, kaynak: f.kaynak, belge_no: f.belge_no, tutar_kurus: f.borc_toplami })),
    };
  },
);

const fisDetayi = arac('fis_detayi', 'Bir fişin satırlarını ve ayrıntılarını getirir.', { id: { type: 'string' } }, ['id'], z.object({ id: z.string().uuid() }), async (x, g) =>
  defter.fisDetayi(x.db, g.id),
);

const mizanAraci = arac('mizan', 'Onaylı kayıtlardan tarih aralığı için mizan (tutarlar kuruş).', { bas: tarih, bit: tarih }, ['bas', 'bit'], aralikSema, async (x, g) =>
  rapor.mizan(x.db, g.bas, g.bit),
);

const ekstreAraci = arac(
  'hesap_ekstresi',
  'Bir hesabın (ana hesapsa alt hesaplarıyla) tarih aralığındaki hareketleri ve bakiyesi (tutarlar kuruş, bakiye = borç - alacak).',
  { kod: { type: 'string' }, bas: tarih, bit: tarih },
  ['kod', 'bas', 'bit'],
  aralikSema.extend({ kod: z.string() }),
  async (x, g) => rapor.hesapEkstresi(x.db, g.kod, g.bas, g.bit),
);

const gelirAraci = arac('gelir_tablosu', 'Yönetim amaçlı gelir tablosu (tutarlar kuruş).', { bas: tarih, bit: tarih }, ['bas', 'bit'], aralikSema, async (x, g) =>
  rapor.gelirTablosu(x.db, g.bas, g.bit),
);

const kdvAraci = arac('kdv_ozeti', 'Aylık hesaplanan ve indirilecek KDV özeti (tutarlar kuruş).', { donem: { type: 'string', description: 'YYYY-AA' } }, ['donem'], z.object({ donem: z.string() }), async (x, g) =>
  rapor.kdvOzeti(x.db, g.donem),
);

const posVardiyalari = arac(
  'pos_vardiyalari',
  "POS'ta kapanmış son vardiyalar: satış, tahsilat, kasa farkı ve muhasebeye aktarılma durumu (tutarlar kuruş).",
  { adet: { type: 'integer', description: '1-60' } },
  [],
  z.object({ adet: z.number().int().min(1).max(60).optional() }),
  async (x, g) => pos.posVardiyalari(x.posDb, x.db, g.adet ?? 14),
);

const vardiyaDenetim = arac(
  'pos_vardiya_ayrintisi',
  'Bir POS vardiyasının denetim verisi: personel bazında satış, iptal, ikram ve indirimler; iptal edilen ödemeler; kasa hareketleri; ' +
    'hassas işlemlerin tek tek kaydı (kim yaptı, kim onayladı, sebep); son 30 vardiyanın ortalamaları. Tutarlar kuruş.',
  { vardiya_id: { type: 'string' } },
  ['vardiya_id'],
  z.object({ vardiya_id: z.string().uuid() }),
  async (x, g) => pos.vardiyaDenetimVerisi(x.posDb, g.vardiya_id),
);

const satirSemasi = z.object({
  hesap_kodu: z.string(),
  cari_id: z.string().uuid().nullish(),
  aciklama: z.string().max(500),
  borc: z.number().int().nonnegative(),
  alacak: z.number().int().nonnegative(),
});

const taslakFis = arac(
  'taslak_fis_olustur',
  'Onay bekleyen bir yevmiye fişi taslağı hazırlar. Fiş, kullanıcı onaylayana kadar deftere girmez. Tutarlar KURUŞ cinsinden tam sayıdır (1.250,50 TL = 125050). ' +
    'Her satırda borç veya alacaktan yalnızca biri sıfırdan büyük olmalı, toplam borç toplam alacağa eşit olmalı, yalnızca kayit_yapilabilir hesaplar kullanılmalı. ' +
    'Aynı belge numarasıyla reddedilmemiş bir fiş varsa reddedilir.',
  {
    tarih: { ...tarih, description: 'Kayıt tarihi (genellikle belge tarihi), YYYY-AA-GG' },
    aciklama: { type: 'string', description: 'Kısa fiş açıklaması, ör. "Süt A.Ş. süt alımı faturası"' },
    belge_turu: { type: 'string', description: 'e-Fatura, e-Arşiv fatura, Kağıt fatura, Fiş, Dekont...' },
    belge_no: { type: 'string' },
    belge_tarihi: tarih,
    gerekce: { type: 'string', description: 'Kullanıcıya gösterilecek kısa açıklama: hangi hesabı neden seçtin, tutarları nereden aldın.' },
    inceleme_notu: { type: 'string', description: 'Kullanıcının özellikle kontrol etmesi gereken bir şey varsa (emin olmadığın hesap, eksik bilgi, yeni tedarikçi). Yoksa boş bırak.' },
    satirlar: {
      type: 'array',
      minItems: 2,
      items: {
        type: 'object',
        properties: {
          hesap_kodu: { type: 'string' },
          cari_id: { type: ['string', 'null'], description: 'Cari hesabı ilgilendiren satırda cari_ara ile bulunan id' },
          aciklama: { type: 'string' },
          borc: { type: 'integer', description: 'kuruş' },
          alacak: { type: 'integer', description: 'kuruş' },
        },
        required: ['hesap_kodu', 'aciklama', 'borc', 'alacak'],
        additionalProperties: false,
      },
    },
  },
  ['tarih', 'aciklama', 'gerekce', 'satirlar'],
  z.object({
    tarih: z.string(),
    aciklama: z.string().max(500),
    belge_turu: z.string().max(100).nullish(),
    belge_no: z.string().max(100).nullish(),
    belge_tarihi: z.string().nullish(),
    gerekce: z.string().max(4000),
    inceleme_notu: z.string().max(2000).nullish(),
    satirlar: z.array(satirSemasi).min(2),
  }),
  async (x, g) => {
    if (g.belge_no?.trim()) {
      const ayni = await tekSatir(x.db, `SELECT id, durum, yevmiye_no FROM fisler WHERE belge_no = $1 AND durum <> 'reddedildi' LIMIT 1`, [g.belge_no.trim()]);
      if (ayni) throw new IsHatasi(409, `Bu belge numarasıyla zaten bir fiş var (fiş ${ayni.id}, durum ${ayni.durum}). Mükerrer kayıt yapılmadı.`, 'CAKISMA');
    }
    const id = await islem(x.db, (c) =>
      defter.fisOlustur(c, x.b, g, { gerekce: g.gerekce, inceleme_notu: g.inceleme_notu || null, belge_id: x.belgeId ?? null }),
    );
    x.olusanFisler.push(id);
    return { fis_id: id, durum: 'taslak', mesaj: 'Taslak hazırlandı; kullanıcı onaylayınca deftere geçecek.' };
  },
);

export const OKUMA_ARACLARI = [bugunAraci, hesapAra, cariAra, fisAra, fisDetayi, mizanAraci, ekstreAraci, gelirAraci, kdvAraci, posVardiyalari, vardiyaDenetim];
export const ARAC_SETLERI = {
  belge: [bugunAraci, hesapAra, cariAra, fisAra, fisDetayi, taslakFis],
  denetim: [bugunAraci, posVardiyalari, vardiyaDenetim, fisAra, fisDetayi],
  danisman: [...OKUMA_ARACLARI, taslakFis],
};

export type AracSeti = keyof typeof ARAC_SETLERI;

/** Aracı çalıştırır; hatayı modele anlaşılır bir metin olarak geri verir. */
export async function aracCalistir(set: AracSeti, ad: string, girdi: unknown, x: AracBaglami): Promise<{ icerik: string; hata: boolean }> {
  const a = (ARAC_SETLERI[set] as unknown as Arac<z.ZodTypeAny>[]).find((t) => t.tanim.name === ad);
  if (!a) return { icerik: `Bilinmeyen araç: ${ad}`, hata: true };
  const p = a.sema.safeParse(girdi ?? {});
  if (!p.success) return { icerik: 'Geçersiz girdi: ' + p.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '), hata: true };
  try {
    return { icerik: JSON.stringify(await a.calistir(x, p.data)), hata: false };
  } catch (e: any) {
    if (e instanceof IsHatasi || e?.code === 'P0001') return { icerik: e.message, hata: true };
    throw e;
  }
}

export const aracTanimlari = (set: AracSeti) => ARAC_SETLERI[set].map((a) => a.tanim);

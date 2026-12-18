/**
 * Yeni nesil ÖKC (yazar kasa POS) bağlantısı.
 *
 * Perakende satış yazılımının ÖKC ile entegre çalışması yasal zorunluluktur. Kafede Ingenico
 * Move/5000 F cihazları var; yerel sunucu bunlara iç ağda (Wi-Fi) GMP-3 protokolüyle bağlanacak.
 * Gerçek sürücü Ingenico'nun GMP-3 harici yazılım dokümanı alınınca `ingenico_gmp3` olarak
 * yazılacak. O zamana kadar `simulator` sürücüsü kullanılır: akış uçtan uca denenebilir ama
 * simülatör MALİ FİŞ ÜRETMEZ.
 */
import type { Db } from './db';
import { yeniId } from './db';
import { IsHatasi } from './hatalar';

export interface OkcCihazKaydi {
  id: string;
  ad: string;
  sicil_no: string | null;
  ip: string | null;
  port: number | null;
  surucu: 'simulator' | 'ingenico_gmp3';
  kdv_departmanlari: Record<string, number>;
}

export interface OkcSatirDto {
  ad: string;
  miktar: number;
  /** Satırın ödenecek tutarı, KDV dahil (kuruş) */
  tutar: number;
  kdvOrani: number;
  departman: number;
}

export interface OkcSatisIstegi {
  adisyonNo: number;
  satirlar: OkcSatirDto[];
  odeme: { yontem: 'nakit' | 'kart' | 'yemek_karti'; tutar: number };
  /** Hesabın son ödemesi mi; ise fiş kapanır */
  fisiKapat: boolean;
}

export interface OkcSatisYaniti {
  fisNo: string;
  zNo: string;
  bankaOnayKodu: string | null;
}

export interface OkcIptalIstegi {
  fisNo: string;
  zNo: string;
  yontem: string;
  tutar: number;
}

export interface OkcSurucu {
  satis(istek: OkcSatisIstegi): Promise<OkcSatisYaniti>;
  iptal(istek: OkcIptalIstegi): Promise<void>;
}

/** Yalnızca deneme ve test için. Mali değeri yoktur. */
export class SimulatorOkc implements OkcSurucu {
  private fisSayaci = 0;
  /** true iken cihaz yanıt vermiyormuş gibi davranır (testler için) */
  arizali = false;
  constructor(private zNo = '0001') {}

  async satis(istek: OkcSatisIstegi): Promise<OkcSatisYaniti> {
    if (this.arizali) throw new Error('Cihaz yanıt vermedi (simülasyon)');
    this.fisSayaci += 1;
    return {
      fisNo: String(this.fisSayaci).padStart(4, '0'),
      zNo: this.zNo,
      bankaOnayKodu: istek.odeme.yontem === 'nakit' ? null : `SIM${String(this.fisSayaci).padStart(6, '0')}`,
    };
  }

  async iptal(): Promise<void> {
    if (this.arizali) throw new Error('Cihaz yanıt vermedi (simülasyon)');
  }
}

/** ÖKC'ye fiş kesilmesi zorunlu ödeme yöntemleri */
export const OKC_YONTEMLERI = ['nakit', 'kart', 'yemek_karti'] as const;

export const okcHatasi = (cihaz: string, e: unknown) =>
  new IsHatasi(502, `${cihaz}: ${(e as Error).message}. Ödeme kaydedilmedi; cihazı kontrol edip tekrar deneyin.`, 'OKC_HATASI');

/**
 * Cihaz başına sürücü tutar ve her isteği `okc_islemleri` tablosuna yazar. Günlük, ödemenin
 * veritabanı işleminden ayrı bağlantıyla yazılır: ödeme geri alınsa bile cihazda gerçekte ne
 * olduğu kayıtta kalır.
 */
export class OkcYoneticisi {
  private suruculer = new Map<string, OkcSurucu>();

  constructor(private db: Db) {}

  surucu(cihaz: OkcCihazKaydi): OkcSurucu {
    let s = this.suruculer.get(cihaz.id);
    if (!s) {
      if (cihaz.surucu !== 'simulator') {
        throw new IsHatasi(409, `${cihaz.ad}: ${cihaz.surucu} sürücüsü henüz hazır değil`, 'OKC_HATASI');
      }
      s = new SimulatorOkc();
      this.suruculer.set(cihaz.id, s);
    }
    return s;
  }

  /** Testlerde bir cihaza belirli sürücü yerleştirmek için */
  ayarla(cihazId: string, surucu: OkcSurucu) {
    this.suruculer.set(cihazId, surucu);
  }

  async satis(
    cihaz: OkcCihazKaydi,
    istek: OkcSatisIstegi,
    kayit: { adisyonId: string; odemeId: string; personelId: string },
  ): Promise<OkcSatisYaniti> {
    try {
      const yanit = await this.surucu(cihaz).satis(istek);
      await this.gunlukYaz(cihaz.id, 'satis', istek, yanit, null, kayit);
      return yanit;
    } catch (e) {
      if (e instanceof IsHatasi) throw e;
      await this.gunlukYaz(cihaz.id, 'satis', istek, null, (e as Error).message, kayit);
      throw okcHatasi(cihaz.ad, e);
    }
  }

  async iptal(
    cihaz: OkcCihazKaydi,
    istek: OkcIptalIstegi,
    kayit: { adisyonId: string; odemeId: string; personelId: string },
  ): Promise<void> {
    try {
      await this.surucu(cihaz).iptal(istek);
      await this.gunlukYaz(cihaz.id, 'iptal', istek, { tamam: true }, null, kayit);
    } catch (e) {
      if (e instanceof IsHatasi) throw e;
      await this.gunlukYaz(cihaz.id, 'iptal', istek, null, (e as Error).message, kayit);
      throw okcHatasi(cihaz.ad, e);
    }
  }

  private async gunlukYaz(
    cihazId: string,
    tur: 'satis' | 'iptal',
    istek: unknown,
    yanit: unknown,
    hata: string | null,
    k: { adisyonId: string; odemeId: string; personelId: string },
  ) {
    await this.db.query(
      `INSERT INTO okc_islemleri (id, okc_cihaz_id, adisyon_id, odeme_id, tur, istek, yanit, basarili, hata, personel_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [yeniId(), cihazId, k.adisyonId, k.odemeId, tur, JSON.stringify(istek), yanit ? JSON.stringify(yanit) : null,
        hata === null, hata, k.personelId],
    );
  }
}

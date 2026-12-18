import type { Rol, Yetki } from './yetkiler';

export type AdisyonTuru = 'masa' | 'paket' | 'gel_al';
export type AdisyonDurumu = 'acik' | 'hesap_istendi' | 'kapali' | 'iptal' | 'birlestirildi';
export type OdemeYontemi = 'nakit' | 'kart' | 'yemek_karti' | 'havale' | 'cari';
export type MutfakDurumu = 'bekliyor' | 'hazirlaniyor' | 'hazir' | 'servis';
export type MasaDurumu = 'bos' | 'dolu' | 'hesap_istendi';

export const ODEME_YONTEMI_ADLARI: Record<OdemeYontemi, string> = {
  nakit: 'Nakit',
  kart: 'Kredi Kartı',
  yemek_karti: 'Yemek Kartı',
  havale: 'Havale/EFT',
  cari: 'Cari Hesap',
};

export interface Personel {
  id: string;
  ad: string;
  rol: Rol;
  yetkiler: Yetki[];
}

export interface GirisCevabi {
  token: string;
  personel: Personel;
}

export interface MasaOzeti {
  id: string;
  ad: string;
  kapasite: number;
  x: number;
  y: number;
  genislik: number;
  yukseklik: number;
  sekil: 'kare' | 'yuvarlak';
  durum: MasaDurumu;
  adisyon: null | {
    id: string;
    no: number;
    toplam: number;
    kalan: number;
    garson_adi: string;
    acilis_zamani: string;
    kisi_sayisi: number | null;
    gonderilmemis_var: boolean;
  };
}

export interface BolgeOzeti {
  id: string;
  ad: string;
  masalar: MasaOzeti[];
}

export interface Secenek {
  id: string;
  ad: string;
  ek_fiyat: number;
}

export interface SecenekGrubu {
  id: string;
  ad: string;
  coklu: boolean;
  zorunlu: boolean;
  secenekler: Secenek[];
}

export interface Urun {
  id: string;
  kategori_id: string;
  ad: string;
  fiyat: number;
  kdv_orani: number;
  istasyon_id: string | null;
  secenek_grubu_idleri: string[];
}

export interface Kategori {
  id: string;
  ad: string;
  renk: string;
}

export interface Menu {
  kategoriler: Kategori[];
  urunler: Urun[];
  secenek_gruplari: SecenekGrubu[];
}

export interface AdisyonSatiri {
  id: string;
  urun_id: string;
  urun_adi: string;
  miktar: number;
  birim_fiyat: number;
  secenek_toplami: number;
  brut_tutar: number;
  indirim_tutari: number;
  tutar: number;
  kdv_orani: number;
  kdv_tutari: number;
  ikram: boolean;
  iptal: boolean;
  iptal_sebebi: string | null;
  not: string | null;
  koltuk_no: number | null;
  gonderildi: boolean;
  mutfak_durumu: MutfakDurumu;
  odendi: boolean;
  secenekler: { ad: string; ek_fiyat: number }[];
  ekleyen_adi: string;
  created_at: string;
}

export interface Odeme {
  id: string;
  tutar: number;
  yontem: OdemeYontemi;
  alinan: number | null;
  para_ustu: number;
  iptal: boolean;
  personel_adi: string;
  created_at: string;
  /** Yazar kasa POS'tan kesildiyse */
  okc_cihaz_adi: string | null;
  okc_fis_no: string | null;
  z_no: string | null;
}

/** Yazar kasa POS (yeni nesil ÖKC) cihazı */
export interface OkcCihazi {
  id: string;
  ad: string;
  banka: string | null;
  sicil_no: string | null;
  ip: string | null;
  port: number | null;
  surucu: 'simulator' | 'ingenico_gmp3';
  kdv_departmanlari: Record<string, number>;
  aktif: boolean;
  sira: number;
}

export interface AdisyonDetayi {
  id: string;
  no: number;
  tur: AdisyonTuru;
  durum: AdisyonDurumu;
  masa_id: string | null;
  masa_adi: string | null;
  garson_id: string;
  garson_adi: string;
  kisi_sayisi: number | null;
  musteri_adi: string | null;
  acilis_zamani: string;
  kapanis_zamani: string | null;
  satirlar: AdisyonSatiri[];
  odemeler: Odeme[];
  toplam: number;
  indirim: number;
  odenen: number;
  kalan: number;
  kdv_dokumu: { oran: number; matrah: number; kdv: number }[];
}

export interface MutfakSatiri {
  id: string;
  urun_adi: string;
  miktar: number;
  secenekler: string[];
  not: string | null;
  mutfak_durumu: MutfakDurumu;
  gonderim_zamani: string;
}

export interface MutfakFisi {
  adisyon_id: string;
  adisyon_no: number;
  masa_adi: string | null;
  tur: AdisyonTuru;
  garson_adi: string;
  satirlar: MutfakSatiri[];
}

export interface Vardiya {
  id: string;
  durum: 'acik' | 'kapali';
  acilis_zamani: string;
  kapanis_zamani: string | null;
  acilis_nakdi: number;
  acan_adi: string;
  beklenen_nakit: number | null;
  sayilan_nakit: number | null;
  fark: number | null;
}

export interface VardiyaRaporu {
  vardiya: Vardiya;
  ciro: number;
  adisyon_sayisi: number;
  acik_adisyon_sayisi: number;
  odeme_dokumu: { yontem: OdemeYontemi; tutar: number; adet: number }[];
  /** Yazar kasa POS başına toplamlar; her cihazın Z raporuyla karşılaştırılır */
  okc_dokumu: { id: string; ad: string; banka: string | null; fis_sayisi: number; tutar: number; nakit: number; kart: number; z_nolari: string[] }[];
  kasa_hareketleri: { tur: string; tutar: number; aciklama: string; zaman: string }[];
  beklenen_nakit: number;
  ikram_toplami: number;
  iptal_toplami: number;
  indirim_toplami: number;
  en_cok_satanlar: { urun_adi: string; miktar: number; tutar: number }[];
  personel: { ad: string; adisyon_sayisi: number; ciro: number }[];
  kdv_dokumu: { oran: number; matrah: number; kdv: number }[];
}

/** Sunucunun WebSocket ile tüm cihazlara yaydığı olaylar */
export type YayinOlayi =
  | { tip: 'salon' }
  | { tip: 'adisyon'; adisyon_id: string }
  | { tip: 'mutfak'; istasyon_idleri: string[] }
  | { tip: 'vardiya' }
  | { tip: 'menu' }
  | { tip: 'yazici_hatasi'; istasyon_adi: string; mesaj: string; duzeldi?: boolean }
  /** Fiş kuyruğu değişti */
  | { tip: 'yazdirma' }
  /** Sunucunun düzenli "buradayım" sinyali: tablet bağlantının koptuğunu bundan anlar */
  | { tip: 'nabiz' }
  /** Tabletin kendi ürettiği olay: bağlantı yeniden kuruldu, ekranlar tazelenmeli */
  | { tip: 'yenile' };

/** Fiş kuyruğunun durumu */
export interface YazdirmaDurumu {
  bekleyen: number;
  istasyonlar: { istasyon_id: string; istasyon_adi: string; bekleyen: number; en_eski: string; son_hata: string | null }[];
}

/** API hata gövdesi */
export interface ApiHatasi {
  hata: string;
  kod?: 'ONAY_GEREKLI' | 'YETKISIZ' | 'OTURUM_GEREKLI' | 'GECERSIZ' | 'BULUNAMADI' | 'CAKISMA' | 'OKC_HATASI';
  yetki?: Yetki;
}

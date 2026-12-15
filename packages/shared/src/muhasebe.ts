/**
 * Marangoz Muhasebe ortak tipleri. Tutarlar kuruş cinsinden tam sayıdır.
 */

export type MuhasebeRolu = 'yonetici' | 'muhasebeci' | 'musavir';

export const MUHASEBE_ROL_ADLARI: Record<MuhasebeRolu, string> = {
  yonetici: 'Yönetici',
  muhasebeci: 'Muhasebeci',
  musavir: 'Mali müşavir (salt okuma)',
};

export type MuhasebeYetkisi =
  | 'defter.oku'
  | 'defter.yaz' // taslak fiş hazırlama, cari ve hesap ekleme, POS aktarımı
  | 'defter.onayla' // taslak fişi kesinleştirme veya reddetme
  | 'kullanici.yonet'
  | 'ayar.yonet';

const ROL_YETKILERI: Record<MuhasebeRolu, MuhasebeYetkisi[]> = {
  yonetici: ['defter.oku', 'defter.yaz', 'defter.onayla', 'kullanici.yonet', 'ayar.yonet'],
  muhasebeci: ['defter.oku', 'defter.yaz', 'defter.onayla'],
  musavir: ['defter.oku'],
};

export function muhasebeYetkisiVar(rol: MuhasebeRolu, yetki: MuhasebeYetkisi): boolean {
  return ROL_YETKILERI[rol]?.includes(yetki) ?? false;
}

export interface MuhasebeKullanici {
  id: string;
  ad: string;
  kullanici_adi: string;
  rol: MuhasebeRolu;
  aktif: boolean;
}

export type HesapTuru = 'aktif' | 'pasif' | 'gelir' | 'gider';

export interface Hesap {
  kod: string;
  ad: string;
  ust_kod: string | null;
  tur: HesapTuru;
  aktif: boolean;
  /** Alt hesabı yoksa kayıt yapılabilir */
  kayit_yapilabilir: boolean;
}

export type CariTuru = 'tedarikci' | 'musteri' | 'diger';

export interface Cari {
  id: string;
  tur: CariTuru;
  unvan: string;
  vkn_tckn: string | null;
  vergi_dairesi: string | null;
  telefon: string | null;
  eposta: string | null;
  adres: string | null;
  iban: string | null;
  vade_gun: number;
  varsayilan_hesap: string | null;
  notu: string | null;
  aktif: boolean;
  /** Onaylı kayıtlara göre borç - alacak */
  bakiye: number;
}

export type FisDurumu = 'taslak' | 'onayli' | 'reddedildi';
export type FisKaynagi = 'elle' | 'pos' | 'ters_kayit' | 'ajan';
export type Aktor = 'kullanici' | 'sistem' | 'claude';

export interface FisSatiri {
  id?: string;
  sira?: number;
  hesap_kodu: string;
  hesap_adi?: string;
  cari_id: string | null;
  cari_unvan?: string | null;
  aciklama: string | null;
  borc: number;
  alacak: number;
}

export interface Fis {
  id: string;
  yevmiye_no: number | null;
  tarih: string; // YYYY-MM-DD
  aciklama: string;
  durum: FisDurumu;
  kaynak: FisKaynagi;
  kaynak_ref: string | null;
  kaynak_alt: string | null;
  belge_turu: string | null;
  belge_no: string | null;
  belge_tarihi: string | null;
  hazirlayan_turu: Aktor;
  hazirlayan_adi: string | null;
  gerekce: string | null;
  inceleme_notu: string | null;
  onaylayan_turu: 'kullanici' | 'sistem' | null;
  onaylayan_adi: string | null;
  onay_zamani: string | null;
  red_sebebi: string | null;
  ters_kaydi_fis_id: string | null;
  /** Bu fişi düzelten ters kaydın kimliği (varsa) */
  ters_kayit_id: string | null;
  /** Fişin dayandığı yüklenmiş belge (fatura görseli, PDF, XML) */
  belge_id?: string | null;
  belge_adi?: string | null;
  /** Fişi hazırlayan Claude çalışması */
  ajan_calisma_id?: string | null;
  created_at: string;
  borc_toplami: number;
  alacak_toplami: number;
  satirlar?: FisSatiri[];
}

export interface FisGirdisi {
  tarih: string;
  aciklama: string;
  belge_turu?: string | null;
  belge_no?: string | null;
  belge_tarihi?: string | null;
  satirlar: Array<{ hesap_kodu: string; cari_id?: string | null; aciklama?: string | null; borc: number; alacak: number }>;
}

export interface MizanSatiri {
  kod: string;
  ad: string;
  seviye: number;
  borc: number;
  alacak: number;
  borc_bakiye: number;
  alacak_bakiye: number;
}

export interface Mizan {
  baslangic: string;
  bitis: string;
  satirlar: MizanSatiri[];
  toplam: { borc: number; alacak: number; borc_bakiye: number; alacak_bakiye: number };
}

export interface EkstreSatiri {
  fis_id: string;
  yevmiye_no: number;
  tarih: string;
  aciklama: string;
  hesap_kodu: string;
  borc: number;
  alacak: number;
  bakiye: number;
}

export interface Ekstre {
  baslik: string;
  devir: number;
  satirlar: EkstreSatiri[];
  bakiye: number;
}

export interface GelirTablosu {
  baslangic: string;
  bitis: string;
  gelirler: Array<{ kod: string; ad: string; tutar: number }>;
  giderler: Array<{ kod: string; ad: string; tutar: number }>;
  gelir_toplami: number;
  gider_toplami: number;
  sonuc: number;
}

export interface KdvOzeti {
  donem: string; // YYYY-MM
  hesaplanan: Array<{ oran: number; matrah: number; kdv: number }>;
  indirilecek: Array<{ oran: number; matrah: number; kdv: number }>;
  hesaplanan_toplam: number;
  indirilecek_toplam: number;
  /** pozitifse ödenecek, negatifse sonraki aya devreden */
  fark: number;
}

export interface PosVardiyasi {
  vardiya_id: string;
  acilis_zamani: string;
  kapanis_zamani: string;
  acan_adi: string;
  ciro: number;
  tahsilat: number;
  kasa_farki: number;
  aktarildi: boolean;
  fisler: Array<{ id: string; kaynak_alt: string; durum: FisDurumu; yevmiye_no: number | null }>;
}

export interface PosAktarimSonucu {
  vardiya_id: string;
  fisler: Array<{ id: string; kaynak_alt: string; durum: FisDurumu; inceleme_notu: string | null }>;
}

export interface MuhasebeOzeti {
  onay_bekleyen: number;
  aktarilmamis_vardiya: number | null; // POS'a ulaşılamazsa null
  bu_ay: { gelir: number; gider: number; kasa: number; banka: number };
}

export interface MuhasebeAyarlari {
  pos_otomatik_onay: boolean;
  isletme_unvani: string;
  vergi_dairesi: string;
  vergi_no: string;
  /** POS havale tahsilatları ve bankaya yatırılan nakit bu hesaba yazılır */
  varsayilan_banka_hesabi: string;
  /** Claude ajanları açık mı */
  ajanlar_acik: boolean;
  /** Ajanların aylık harcama sınırı (ABD doları); aşılınca yeni çalışma başlamaz */
  ajan_aylik_butce_usd: number;
}

export type AjanTuru = 'belge' | 'denetim' | 'danisman';

export interface AjanCalismasi {
  id: string;
  ajan: AjanTuru;
  durum: 'calisiyor' | 'tamamlandi' | 'hata';
  baslatan_adi: string | null;
  model: string;
  baslik: string;
  belge_id: string | null;
  belge_adi: string | null;
  vardiya_id: string | null;
  sonuc_metni: string | null;
  hata: string | null;
  arac_cagrilari: Array<{ ad: string; hata: boolean; ozet: string }>;
  olusan_fisler: string[];
  giris_token: number;
  cikis_token: number;
  maliyet_usd: number;
  created_at: string;
  updated_at: string;
  /** Danışman sohbetinde görünen mesajlar */
  sohbet?: Array<{ rol: 'kullanici' | 'claude'; metin: string }>;
}

export interface AjanDurumu {
  anahtar_tanimli: boolean;
  acik: boolean;
  model: string;
  bu_ay_harcama_usd: number;
  aylik_butce_usd: number;
}

export interface Belge {
  id: string;
  ad: string;
  mime: string;
  boyut: number;
  created_at: string;
  /** Aynı dosya daha önce yüklendiyse true */
  zaten_vardi?: boolean;
}

-- Marangoz POS: 1. aşama temel şema
-- Kurallar: UUIDv7 kimlikler, kuruş cinsinden tam sayı tutarlar, fiziksel silme yok (deleted_at),
-- olay günlükleri değiştirilemez.

CREATE OR REPLACE FUNCTION ortak_guncelle() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION degistirilemez() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% tablosu değiştirilemez (yalnızca ekleme yapılabilir)', TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

-- Ortak alanları ve güncelleme tetikleyicisini ekleyen yardımcı
CREATE OR REPLACE FUNCTION ortak_alanlari_ekle(tablo text) RETURNS void AS $$
BEGIN
  EXECUTE format('ALTER TABLE %I
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN created_by uuid,
    ADD COLUMN device_id uuid,
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN version integer NOT NULL DEFAULT 1,
    ADD COLUMN deleted_at timestamptz', tablo);
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION ortak_guncelle()',
    tablo || '_guncelle', tablo);
END $$ LANGUAGE plpgsql;

-- Personel ve cihazlar ------------------------------------------------------

CREATE TABLE personel (
  id uuid PRIMARY KEY,
  ad text NOT NULL,
  rol text NOT NULL CHECK (rol IN ('garson', 'kasiyer', 'mutfak', 'yonetici')),
  pin_ozeti text NOT NULL,
  aktif boolean NOT NULL DEFAULT true,
  sira integer NOT NULL DEFAULT 0
);
SELECT ortak_alanlari_ekle('personel');

CREATE TABLE cihazlar (
  id uuid PRIMARY KEY,
  tur text NOT NULL DEFAULT 'tarayici',
  ad text,
  ip text,
  son_gorulme timestamptz NOT NULL DEFAULT now()
);
SELECT ortak_alanlari_ekle('cihazlar');

CREATE TABLE oturumlar (
  id uuid PRIMARY KEY,
  personel_id uuid NOT NULL REFERENCES personel(id),
  token_ozeti text NOT NULL UNIQUE,
  cihaz_id uuid,
  olusturma timestamptz NOT NULL DEFAULT now(),
  son_kullanim timestamptz NOT NULL,
  kapandi_at timestamptz
);

-- Salon --------------------------------------------------------------------

CREATE TABLE bolgeler (
  id uuid PRIMARY KEY,
  ad text NOT NULL,
  sira integer NOT NULL DEFAULT 0,
  servis_ucreti_orani numeric(5,2) NOT NULL DEFAULT 0
);
SELECT ortak_alanlari_ekle('bolgeler');

CREATE TABLE masalar (
  id uuid PRIMARY KEY,
  bolge_id uuid NOT NULL REFERENCES bolgeler(id),
  ad text NOT NULL,
  kapasite integer NOT NULL DEFAULT 4,
  x integer NOT NULL DEFAULT 0,
  y integer NOT NULL DEFAULT 0,
  genislik integer NOT NULL DEFAULT 100,
  yukseklik integer NOT NULL DEFAULT 100,
  sekil text NOT NULL DEFAULT 'kare' CHECK (sekil IN ('kare', 'yuvarlak'))
);
SELECT ortak_alanlari_ekle('masalar');

-- Menü ---------------------------------------------------------------------

CREATE TABLE istasyonlar (
  id uuid PRIMARY KEY,
  ad text NOT NULL,
  yazici_ip text,
  yazici_port integer NOT NULL DEFAULT 9100,
  ekran_var boolean NOT NULL DEFAULT true,
  sira integer NOT NULL DEFAULT 0
);
SELECT ortak_alanlari_ekle('istasyonlar');

CREATE TABLE kategoriler (
  id uuid PRIMARY KEY,
  ad text NOT NULL,
  sira integer NOT NULL DEFAULT 0,
  renk text NOT NULL DEFAULT '#4C8C3F'
);
SELECT ortak_alanlari_ekle('kategoriler');

CREATE TABLE urunler (
  id uuid PRIMARY KEY,
  kategori_id uuid NOT NULL REFERENCES kategoriler(id),
  ad text NOT NULL,
  fiyat integer NOT NULL CHECK (fiyat >= 0),          -- KDV dahil, kuruş
  kdv_orani integer NOT NULL CHECK (kdv_orani IN (0, 1, 10, 20)),
  istasyon_id uuid REFERENCES istasyonlar(id),
  okc_departman integer,                              -- 2. aşama: ÖKC departman eşleşmesi
  aktif boolean NOT NULL DEFAULT true,
  sira integer NOT NULL DEFAULT 0
);
SELECT ortak_alanlari_ekle('urunler');

CREATE TABLE secenek_gruplari (
  id uuid PRIMARY KEY,
  ad text NOT NULL,
  coklu boolean NOT NULL DEFAULT false,
  zorunlu boolean NOT NULL DEFAULT false
);
SELECT ortak_alanlari_ekle('secenek_gruplari');

CREATE TABLE secenekler (
  id uuid PRIMARY KEY,
  grup_id uuid NOT NULL REFERENCES secenek_gruplari(id),
  ad text NOT NULL,
  ek_fiyat integer NOT NULL DEFAULT 0,
  sira integer NOT NULL DEFAULT 0
);
SELECT ortak_alanlari_ekle('secenekler');

CREATE TABLE urun_secenek_gruplari (
  urun_id uuid NOT NULL REFERENCES urunler(id),
  grup_id uuid NOT NULL REFERENCES secenek_gruplari(id),
  sira integer NOT NULL DEFAULT 0,
  PRIMARY KEY (urun_id, grup_id)
);

-- Kasa ---------------------------------------------------------------------

CREATE TABLE vardiyalar (
  id uuid PRIMARY KEY,
  durum text NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'kapali')),
  acan_personel_id uuid NOT NULL REFERENCES personel(id),
  kapatan_personel_id uuid REFERENCES personel(id),
  acilis_zamani timestamptz NOT NULL DEFAULT now(),
  kapanis_zamani timestamptz,
  acilis_nakdi integer NOT NULL DEFAULT 0,
  beklenen_nakit integer,
  sayilan_nakit integer,
  fark integer,
  aciklama text
);
SELECT ortak_alanlari_ekle('vardiyalar');
CREATE UNIQUE INDEX tek_acik_vardiya ON vardiyalar ((true)) WHERE durum = 'acik';

-- Adisyon ------------------------------------------------------------------

CREATE TABLE adisyonlar (
  id uuid PRIMARY KEY,
  no bigserial NOT NULL UNIQUE,
  tur text NOT NULL CHECK (tur IN ('masa', 'paket', 'gel_al')),
  durum text NOT NULL DEFAULT 'acik'
    CHECK (durum IN ('acik', 'hesap_istendi', 'kapali', 'iptal', 'birlestirildi')),
  masa_id uuid REFERENCES masalar(id),
  garson_id uuid NOT NULL REFERENCES personel(id),
  kisi_sayisi integer,
  musteri_adi text,
  acilis_zamani timestamptz NOT NULL DEFAULT now(),
  kapanis_zamani timestamptz,
  vardiya_id uuid REFERENCES vardiyalar(id),
  birlestirildigi_adisyon_id uuid REFERENCES adisyonlar(id),
  notu text,
  -- 2. aşama alanları (yasal entegrasyon)
  e_adisyon_ettn uuid,
  okc_fis_no text,
  e_arsiv_ettn uuid,
  CHECK (tur <> 'masa' OR masa_id IS NOT NULL)
);
SELECT ortak_alanlari_ekle('adisyonlar');
-- Bir masada aynı anda tek açık adisyon
CREATE UNIQUE INDEX masa_tek_acik_adisyon ON adisyonlar (masa_id)
  WHERE durum IN ('acik', 'hesap_istendi') AND masa_id IS NOT NULL;
CREATE INDEX adisyonlar_durum ON adisyonlar (durum);
CREATE INDEX adisyonlar_vardiya ON adisyonlar (vardiya_id);

CREATE TABLE odemeler (
  id uuid PRIMARY KEY,
  adisyon_id uuid NOT NULL REFERENCES adisyonlar(id),
  vardiya_id uuid NOT NULL REFERENCES vardiyalar(id),
  personel_id uuid NOT NULL REFERENCES personel(id),
  yontem text NOT NULL CHECK (yontem IN ('nakit', 'kart', 'yemek_karti', 'havale', 'cari')),
  tutar integer NOT NULL CHECK (tutar > 0),   -- hesaba sayılan tutar
  alinan integer,                             -- müşteriden alınan (nakit)
  para_ustu integer NOT NULL DEFAULT 0,
  bahsis integer NOT NULL DEFAULT 0,
  iptal boolean NOT NULL DEFAULT false,
  iptal_sebebi text,
  -- 2. aşama: ÖKC
  okc_cihaz_sicil text,
  okc_fis_no text,
  z_no text,
  banka_onay_kodu text
);
SELECT ortak_alanlari_ekle('odemeler');
CREATE INDEX odemeler_adisyon ON odemeler (adisyon_id);
CREATE INDEX odemeler_vardiya ON odemeler (vardiya_id);

CREATE TABLE adisyon_satirlari (
  id uuid PRIMARY KEY,
  adisyon_id uuid NOT NULL REFERENCES adisyonlar(id),
  urun_id uuid NOT NULL REFERENCES urunler(id),
  ana_satir_id uuid REFERENCES adisyon_satirlari(id),  -- bölünerek oluştuysa kaynağı
  -- satış anındaki anlık görüntü
  urun_adi text NOT NULL,
  istasyon_id uuid REFERENCES istasyonlar(id),
  birim_fiyat integer NOT NULL,
  secenek_toplami integer NOT NULL DEFAULT 0,
  miktar integer NOT NULL CHECK (miktar > 0),
  brut_tutar integer NOT NULL,
  indirim_tutari integer NOT NULL DEFAULT 0,
  tutar integer NOT NULL,                     -- net, KDV dahil
  kdv_orani integer NOT NULL,
  kdv_tutari integer NOT NULL,
  ikram boolean NOT NULL DEFAULT false,
  ikram_sebebi text,
  iptal boolean NOT NULL DEFAULT false,
  iptal_sebebi text,
  notu text,
  koltuk_no integer,
  mutfaga_gonderim_zamani timestamptz,
  mutfak_durumu text NOT NULL DEFAULT 'bekliyor'
    CHECK (mutfak_durumu IN ('bekliyor', 'hazirlaniyor', 'hazir', 'servis')),
  hazir_zamani timestamptz,
  servis_zamani timestamptz,
  odeme_id uuid REFERENCES odemeler(id),
  CHECK (indirim_tutari >= 0 AND indirim_tutari <= brut_tutar)
);
SELECT ortak_alanlari_ekle('adisyon_satirlari');
CREATE INDEX satirlar_adisyon ON adisyon_satirlari (adisyon_id);
CREATE INDEX satirlar_mutfak ON adisyon_satirlari (istasyon_id, mutfak_durumu)
  WHERE mutfaga_gonderim_zamani IS NOT NULL AND iptal = false;

CREATE TABLE satir_secenekleri (
  id uuid PRIMARY KEY,
  satir_id uuid NOT NULL REFERENCES adisyon_satirlari(id),
  secenek_id uuid NOT NULL REFERENCES secenekler(id),
  ad text NOT NULL,
  ek_fiyat integer NOT NULL
);
CREATE INDEX satir_secenekleri_satir ON satir_secenekleri (satir_id);

CREATE TABLE kasa_hareketleri (
  id uuid PRIMARY KEY,
  vardiya_id uuid NOT NULL REFERENCES vardiyalar(id),
  personel_id uuid NOT NULL REFERENCES personel(id),
  tur text NOT NULL CHECK (tur IN ('masraf', 'avans', 'bankaya_yatirma', 'para_girisi')),
  tutar integer NOT NULL CHECK (tutar > 0),   -- yön türden gelir: para_girisi +, diğerleri -
  aciklama text NOT NULL,
  belge_no text
);
SELECT ortak_alanlari_ekle('kasa_hareketleri');

-- Değiştirilemez günlükler --------------------------------------------------

CREATE TABLE siparis_olaylari (
  id uuid PRIMARY KEY,
  adisyon_id uuid NOT NULL REFERENCES adisyonlar(id),
  olay_tipi text NOT NULL,
  onceki jsonb,
  sonraki jsonb,
  sebep text,
  personel_id uuid REFERENCES personel(id),
  onaylayan_id uuid REFERENCES personel(id),
  cihaz_id uuid,
  zaman timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX siparis_olaylari_adisyon ON siparis_olaylari (adisyon_id, zaman);
CREATE TRIGGER siparis_olaylari_degistirilemez BEFORE UPDATE OR DELETE ON siparis_olaylari
  FOR EACH ROW EXECUTE FUNCTION degistirilemez();

CREATE TABLE denetim_gunlugu (
  id uuid PRIMARY KEY,
  tablo text NOT NULL,
  kayit_id uuid,
  islem text NOT NULL,
  eski jsonb,
  yeni jsonb,
  aktor_turu text NOT NULL DEFAULT 'personel' CHECK (aktor_turu IN ('personel', 'sistem', 'claude')),
  personel_id uuid REFERENCES personel(id),
  cihaz_id uuid,
  zaman timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER denetim_gunlugu_degistirilemez BEFORE UPDATE OR DELETE ON denetim_gunlugu
  FOR EACH ROW EXECUTE FUNCTION degistirilemez();

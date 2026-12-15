-- Marangoz Muhasebe: defter çekirdeği
-- Kurallar: kuruş cinsinden tam sayı tutarlar, çift taraflı kayıt (borç = alacak),
-- onaylanmış fiş değiştirilemez ve silinemez (yalnızca ters kayıtla düzeltilir),
-- günlükler yalnızca eklemeye açıktır.

CREATE OR REPLACE FUNCTION degistirilemez() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% tablosu değiştirilemez (yalnızca ekleme yapılabilir)', TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

-- Kullanıcılar -------------------------------------------------------------

CREATE TABLE kullanicilar (
  id uuid PRIMARY KEY,
  ad text NOT NULL,
  kullanici_adi text NOT NULL UNIQUE,
  sifre_ozeti text NOT NULL,
  rol text NOT NULL CHECK (rol IN ('yonetici', 'muhasebeci', 'musavir')),
  aktif boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE oturumlar (
  id uuid PRIMARY KEY,
  kullanici_id uuid NOT NULL REFERENCES kullanicilar(id),
  token_ozeti text NOT NULL UNIQUE,
  olusturma timestamptz NOT NULL DEFAULT now(),
  son_kullanim timestamptz NOT NULL,
  kapandi_at timestamptz
);

-- Hesap planı (Tekdüzen) ---------------------------------------------------

CREATE TABLE hesaplar (
  kod text PRIMARY KEY CHECK (kod ~ '^[1-9][0-9]{2}(\.[0-9]{2,3})*$'),
  ad text NOT NULL,
  ust_kod text REFERENCES hesaplar(kod),
  -- aktif/pasif bilanço hesabı, gelir/gider gelir tablosu hesabı, nazım: 9 sınıfı
  tur text NOT NULL CHECK (tur IN ('aktif', 'pasif', 'gelir', 'gider')),
  aktif boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hesaplar_ust ON hesaplar (ust_kod);

-- Cari hesaplar ------------------------------------------------------------

CREATE TABLE cariler (
  id uuid PRIMARY KEY,
  tur text NOT NULL CHECK (tur IN ('tedarikci', 'musteri', 'diger')),
  unvan text NOT NULL,
  vkn_tckn text CHECK (vkn_tckn IS NULL OR vkn_tckn ~ '^[0-9]{10,11}$'),
  vergi_dairesi text,
  telefon text,
  eposta text,
  adres text,
  iban text,
  vade_gun integer NOT NULL DEFAULT 0 CHECK (vade_gun >= 0),
  -- bu carinin kayıtlarında kullanılacak hesap (ör. 320.01 Satıcılar)
  varsayilan_hesap text REFERENCES hesaplar(kod),
  notu text,
  aktif boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX cariler_vkn ON cariler (vkn_tckn) WHERE vkn_tckn IS NOT NULL;

-- Yevmiye fişleri ----------------------------------------------------------

CREATE SEQUENCE yevmiye_no_sirasi;

CREATE TABLE fisler (
  id uuid PRIMARY KEY,
  -- yevmiye madde numarası onay anında, sırayla verilir
  yevmiye_no integer UNIQUE,
  tarih date NOT NULL,
  aciklama text NOT NULL,
  durum text NOT NULL DEFAULT 'taslak' CHECK (durum IN ('taslak', 'onayli', 'reddedildi')),
  -- nereden geldiği: elle, POS gün sonu, ters kayıt, Claude ajanı
  kaynak text NOT NULL DEFAULT 'elle' CHECK (kaynak IN ('elle', 'pos', 'ters_kayit', 'ajan')),
  kaynak_ref text,      -- POS için vardiya kimliği
  kaynak_alt text,      -- POS için 'satis' | 'kasa' | 'sayim'
  belge_turu text,      -- fatura, fiş, dekont, z raporu...
  belge_no text,
  belge_tarihi date,
  hazirlayan_turu text NOT NULL CHECK (hazirlayan_turu IN ('kullanici', 'sistem', 'claude')),
  hazirlayan_id uuid REFERENCES kullanicilar(id),
  -- ajan veya sistem neden böyle kaydettiğini yazar; onay ekranında gösterilir
  gerekce text,
  -- otomatik onaya uygun değilse nedeni
  inceleme_notu text,
  onaylayan_turu text CHECK (onaylayan_turu IN ('kullanici', 'sistem')),
  onaylayan_id uuid REFERENCES kullanicilar(id),
  onay_zamani timestamptz,
  red_sebebi text,
  ters_kaydi_fis_id uuid REFERENCES fisler(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (durum <> 'onayli' OR (yevmiye_no IS NOT NULL AND onay_zamani IS NOT NULL)),
  CHECK (durum <> 'reddedildi' OR red_sebebi IS NOT NULL)
);
CREATE INDEX fisler_tarih ON fisler (tarih) WHERE durum = 'onayli';
CREATE INDEX fisler_durum ON fisler (durum);
-- Aynı POS vardiyası aynı türden iki kez aktarılamaz (reddedilen yeniden aktarılabilir)
CREATE UNIQUE INDEX fisler_kaynak_tek ON fisler (kaynak, kaynak_ref, kaynak_alt)
  WHERE kaynak_ref IS NOT NULL AND durum <> 'reddedildi';
-- Bir fişin tek ters kaydı olur
CREATE UNIQUE INDEX fisler_tek_ters ON fisler (ters_kaydi_fis_id)
  WHERE ters_kaydi_fis_id IS NOT NULL AND durum <> 'reddedildi';

CREATE TABLE fis_satirlari (
  id uuid PRIMARY KEY,
  fis_id uuid NOT NULL REFERENCES fisler(id),
  sira integer NOT NULL,
  hesap_kodu text NOT NULL REFERENCES hesaplar(kod),
  cari_id uuid REFERENCES cariler(id),
  aciklama text,
  borc integer NOT NULL DEFAULT 0 CHECK (borc >= 0),
  alacak integer NOT NULL DEFAULT 0 CHECK (alacak >= 0),
  CHECK ((borc > 0 AND alacak = 0) OR (alacak > 0 AND borc = 0)),
  UNIQUE (fis_id, sira)
);
CREATE INDEX fis_satirlari_hesap ON fis_satirlari (hesap_kodu);
CREATE INDEX fis_satirlari_cari ON fis_satirlari (cari_id) WHERE cari_id IS NOT NULL;

-- Onaylanmış fiş ve satırları değişmez. Onaya geçişte fiş dengeli olmalı.
CREATE OR REPLACE FUNCTION fis_koru() RETURNS trigger AS $$
DECLARE
  b bigint;
  a bigint;
  n integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Fişler silinemez; taslak reddedilir, onaylı fiş ters kayıtla düzeltilir';
  END IF;
  IF OLD.durum <> 'taslak' THEN
    RAISE EXCEPTION 'Onaylanmış veya reddedilmiş fiş değiştirilemez (fiş %)', OLD.id;
  END IF;
  IF NEW.durum = 'onayli' THEN
    SELECT COALESCE(SUM(borc), 0), COALESCE(SUM(alacak), 0), COUNT(*) INTO b, a, n
      FROM fis_satirlari WHERE fis_id = NEW.id;
    IF n < 2 OR b <> a OR b = 0 THEN
      RAISE EXCEPTION 'Fiş dengesiz: borç % / alacak % (% satır)', b, a, n;
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER fisler_koru BEFORE UPDATE OR DELETE ON fisler FOR EACH ROW EXECUTE FUNCTION fis_koru();

CREATE OR REPLACE FUNCTION fis_satiri_koru() RETURNS trigger AS $$
DECLARE
  d text;
BEGIN
  SELECT durum INTO d FROM fisler WHERE id = COALESCE(NEW.fis_id, OLD.fis_id);
  IF d <> 'taslak' THEN
    RAISE EXCEPTION 'Onaylanmış veya reddedilmiş fişin satırları değiştirilemez';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.fis_id <> OLD.fis_id THEN
    RAISE EXCEPTION 'Satır başka fişe taşınamaz';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER fis_satirlari_koru BEFORE INSERT OR UPDATE OR DELETE ON fis_satirlari
  FOR EACH ROW EXECUTE FUNCTION fis_satiri_koru();

-- Ayarlar ------------------------------------------------------------------

CREATE TABLE ayarlar (
  anahtar text PRIMARY KEY,
  deger jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Değiştirilemez günlük -----------------------------------------------------

CREATE TABLE denetim_gunlugu (
  id uuid PRIMARY KEY,
  tablo text NOT NULL,
  kayit_id text,
  islem text NOT NULL,
  ayrinti jsonb,
  aktor_turu text NOT NULL CHECK (aktor_turu IN ('kullanici', 'sistem', 'claude')),
  kullanici_id uuid REFERENCES kullanicilar(id),
  zaman timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX denetim_gunlugu_kayit ON denetim_gunlugu (tablo, kayit_id);
CREATE TRIGGER denetim_gunlugu_degistirilemez BEFORE UPDATE OR DELETE ON denetim_gunlugu
  FOR EACH ROW EXECUTE FUNCTION degistirilemez();

-- 003: Yeni nesil ÖKC (yazar kasa POS) cihazları ve ödemelerin cihaza gönderilmesi
-- Kafede Ingenico Move/5000 F cihazları var (Garanti, DenizBank). Gerçek bağlantı Ingenico'nun
-- GMP-3 dokümanı alınınca 'ingenico_gmp3' sürücüsüyle yapılacak; o zamana kadar 'simulator'
-- sürücüsü yalnızca deneme içindir ve mali fiş üretmez.

CREATE TABLE okc_cihazlari (
  id uuid PRIMARY KEY,
  ad text NOT NULL,                       -- ekranda görünen ad, ör. "Garanti POS"
  banka text,
  sicil_no text,                          -- cihazın mali sicil numarası
  ip text,
  port integer,
  surucu text NOT NULL DEFAULT 'simulator' CHECK (surucu IN ('simulator', 'ingenico_gmp3')),
  -- KDV oranı -> cihazdaki departman numarası (cihazdaki 8 departmanla aynı olmalı)
  kdv_departmanlari jsonb NOT NULL DEFAULT '{"0": 1, "1": 2, "10": 3, "20": 4}',
  aktif boolean NOT NULL DEFAULT true,
  sira integer NOT NULL DEFAULT 0
);
SELECT ortak_alanlari_ekle('okc_cihazlari');

ALTER TABLE odemeler ADD COLUMN okc_cihaz_id uuid REFERENCES okc_cihazlari(id);

-- Cihaza gönderilen her istek ve yanıtı. Ödeme veritabanı işlemi geri alınsa bile
-- cihazda gerçekte ne olduğu burada kalır; değiştirilemez ve silinemez.
CREATE TABLE okc_islemleri (
  id uuid PRIMARY KEY,
  okc_cihaz_id uuid NOT NULL REFERENCES okc_cihazlari(id),
  -- Yabancı anahtar yok: günlük, adisyonu kilitleyen ödeme işleminden ayrı bağlantıyla yazılır
  adisyon_id uuid,
  odeme_id uuid,
  tur text NOT NULL CHECK (tur IN ('satis', 'iptal')),
  istek jsonb NOT NULL,
  yanit jsonb,
  basarili boolean NOT NULL,
  hata text,
  personel_id uuid REFERENCES personel(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX okc_islemleri_adisyon ON okc_islemleri (adisyon_id);
CREATE TRIGGER okc_islemleri_degistirilemez BEFORE UPDATE OR DELETE ON okc_islemleri
  FOR EACH ROW EXECUTE FUNCTION degistirilemez();

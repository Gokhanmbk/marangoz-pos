-- Kesintisiz çalışma: kalıcı fiş kuyruğu, yedek yazıcı ve tekrar eden isteklerin tek kez işlenmesi

ALTER TABLE istasyonlar
  ADD COLUMN yedek_yazici_ip text,
  ADD COLUMN yedek_yazici_port integer NOT NULL DEFAULT 9100;

-- Mutfak/bar fişleri siparişle aynı veritabanı işleminde buraya yazılır; yazıcı kapalıysa
-- kaybolmaz, açılınca sırasıyla basılır.
CREATE TABLE yazdirma_isleri (
  id uuid PRIMARY KEY,
  istasyon_id uuid NOT NULL REFERENCES istasyonlar(id),
  adisyon_id uuid REFERENCES adisyonlar(id),
  fis jsonb NOT NULL,
  durum text NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'basildi', 'iptal')),
  deneme integer NOT NULL DEFAULT 0,
  son_hata text,
  basilan_yazici text,
  created_at timestamptz NOT NULL DEFAULT now(),
  basildi_at timestamptz,
  iptal_eden uuid REFERENCES personel(id)
);
CREATE INDEX yazdirma_bekleyen ON yazdirma_isleri (istasyon_id, created_at) WHERE durum = 'bekliyor';

-- Tabletin bağlantı kopunca tekrar gönderdiği istek ikinci kez işlenmez (çift sipariş/ödeme olmaz)
CREATE TABLE islem_kimlikleri (
  istek_id uuid PRIMARY KEY,
  personel_id uuid REFERENCES personel(id),
  sonuc jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

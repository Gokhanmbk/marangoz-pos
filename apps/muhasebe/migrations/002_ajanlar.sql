-- Marangoz Muhasebe: Claude ajanları ve belgeler

-- Yüklenen belgeler (fatura/fiş fotoğrafı, PDF, e-Fatura XML). İçerik değiştirilemez.
CREATE TABLE belgeler (
  id uuid PRIMARY KEY,
  ad text NOT NULL,
  mime text NOT NULL,
  boyut integer NOT NULL,
  ozet_sha256 text NOT NULL UNIQUE,
  icerik bytea NOT NULL,
  yukleyen_id uuid REFERENCES kullanicilar(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER belgeler_degistirilemez BEFORE UPDATE OR DELETE ON belgeler
  FOR EACH ROW EXECUTE FUNCTION degistirilemez();

-- Her ajan çalışması: kim başlattı, hangi model, ne kadar tuttu, hangi araçları çağırdı, ne sonuçlandı
CREATE TABLE ajan_calismalari (
  id uuid PRIMARY KEY,
  ajan text NOT NULL CHECK (ajan IN ('belge', 'denetim', 'danisman')),
  durum text NOT NULL DEFAULT 'calisiyor' CHECK (durum IN ('calisiyor', 'tamamlandi', 'hata')),
  baslatan_id uuid REFERENCES kullanicilar(id),
  model text NOT NULL,
  baslik text NOT NULL,
  belge_id uuid REFERENCES belgeler(id),
  vardiya_id text,
  -- danışman sohbetinde konuşmanın tamamı (API mesaj biçiminde)
  mesajlar jsonb,
  sonuc_metni text,
  hata text,
  arac_cagrilari jsonb NOT NULL DEFAULT '[]',
  giris_token integer NOT NULL DEFAULT 0,
  cikis_token integer NOT NULL DEFAULT 0,
  onbellek_okuma_token integer NOT NULL DEFAULT 0,
  onbellek_yazma_token integer NOT NULL DEFAULT 0,
  maliyet_usd numeric(12, 6) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ajan_calismalari_zaman ON ajan_calismalari (created_at DESC);
CREATE INDEX ajan_calismalari_belge ON ajan_calismalari (belge_id) WHERE belge_id IS NOT NULL;

-- Ajanın hazırladığı fiş hangi çalışmadan ve hangi belgeden geldi
ALTER TABLE fisler ADD COLUMN ajan_calisma_id uuid REFERENCES ajan_calismalari(id);
ALTER TABLE fisler ADD COLUMN belge_id uuid REFERENCES belgeler(id);
CREATE INDEX fisler_belge ON fisler (belge_id) WHERE belge_id IS NOT NULL;

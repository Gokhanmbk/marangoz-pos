# Marangoz Bahçe Kafe POS

Kafenin yerel sunucusunda çalışan adisyon, kasa ve mutfak sistemi. Tablet, kasa bilgisayarı ve mutfak ekranı aynı web uygulamasını tarayıcıdan açar; internet kesilse de satış sürer.

Mimari ve kapsam belgesi: "Marangoz Bahçe Kafe POS ve Muhasebe Sistemi: Mimari ve Kapsam" (Claude Docs).

## 1. aşama: temel satış (bu sürüm)

- **Salon:** bölgeler (Bahçe, İç Salon), masa planı, canlı masa durumu (boş, dolu, hesap istendi, gönderilmemiş sipariş), paket ve gel-al satış
- **Adisyon:** ürün ve seçenekler (şeker, süt, ekstra shot), not, kişi sayısı, mutfağa gönderim
- **Hassas işlemler:** iptal, ikram, indirim (yüzde/tutar, satırlara orantılı), sebep zorunlu; yetkisi olmayan personel için yönetici PIN onayı
- **Masa işlemleri:** taşıma, birleştirme, ürün bazında başka masaya aktarma (kısmi miktar dahil)
- **Ödeme:** nakit, kart, yemek kartı, havale, cari; parçalı ödeme, ürüne göre ve kişiye göre hesap bölme, para üstü, ödeme iptali
- **Mutfak/bar ekranı:** bar, mutfak, pastane, çay ocağı; süre renkleri, hazırlanıyor/hazır/servis
- **Yazıcı:** istasyon başına ağ termal yazıcısı ve isteğe bağlı yedek yazıcı (ESC/POS, port 9100, Türkçe PC857); iptal fişi
- **Kasa:** vardiya aç/kapat, kasa hareketleri (masraf, avans, bankaya yatırma), gün sonu raporu (ciro, ödeme tipleri, KDV dökümü, en çok satanlar, personel, kasa açığı/fazlası)
- **Yönetim:** ürün ve fiyatlar, sürükle-bırak masa planı, personel ve PIN'ler, yazıcı adresleri
- **İz:** her adisyon işlemi `siparis_olaylari` tablosuna, diğer değişiklikler `denetim_gunlugu` tablosuna kim, ne zaman, hangi cihazdan bilgisiyle yazılır; bu tablolar veritabanı tetikleyicisiyle değiştirilemez ve silinemez

Sonraki aşamalar: ÖKC (Ingenico Move/5000 F, GMP-3) bağlantısı, Mikrogrup üzerinden e-Arşiv/e-Fatura, stok ve reçete, bulut senkronizasyonu ve Claude muhasebe araçları.

## Kesintisiz çalışma (iç ağ)

Sistem internete hiç ihtiyaç duymaz: tabletler, kasa, mutfak ekranları ve yazıcılar kafedeki sunucuyla iç ağ üzerinden konuşur. Sipariş verenden hazırlık noktasına giden veri şu katmanlarla korunur:

| Arıza | Ne olur |
| --- | --- |
| Tabletin Wi-Fi'si kısa süre kopar | İstek birkaç saniye boyunca kendiliğinden yeniden denenir; garson bir şey fark etmez. |
| Wi-Fi uzun süre yok | Sipariş tablette (tarayıcının kalıcı hafızasında) saklanır, adisyonda "bağlantı bekleniyor" olarak görünür; bağlantı gelince siparişi giren garson adına kendiliğinden gider. Tablet kapanıp açılsa da kaybolmaz. |
| Yanıt yolda kaybolur, istek tekrar gider | Her değişiklik isteği bir kimlik taşır (`x-istek-id`); sunucu aynı isteği ikinci kez işlemez. Çift sipariş, çift fiş, çift ödeme olmaz. |
| Yazıcı kapalı, kağıdı bitmiş, kablosu çıkmış | Fiş siparişle aynı veritabanı işleminde kalıcı kuyruğa yazılır. Önce yedek yazıcı denenir; o da yoksa fiş sırada bekler, 5 saniyede bir yeniden denenir ve yazıcı açılınca sırasıyla, gecikmeliyse üstünde "GECİKMELİ FİŞ" yazarak basılır. Sipariş bu arada mutfak ekranında görünür. Tüm cihazlara uyarı gider; kasa gerekirse bekleyen fişleri iptal edebilir. |
| Mutfak ekranının bağlantısı sessizce düşer | Sunucu 10 saniyede bir sinyal yollar; 25 saniye sinyal gelmeyen ekran bağlantıyı yeniden kurar ve kaçırdığı her şeyi tazeler. |
| Sunucu yeniden başlar | Bekleyen fişler ve adisyonlar veritabanındadır; `deploy/marangoz-pos.service` ile sunucu 2 saniyede geri gelir, tabletler kendiliğinden yeniden bağlanır. |

Üst çubuktaki gösterge (Bağlı / Bağlantı yok / N sipariş bekliyor / N fiş basılamadı) dokununca ayrıntıyı açar.

**Ağ için öneriler:** sunucu ve yazıcılar kablolu bağlansın ve sabit IP alsın (modemde DHCP rezervasyonu); sunucu, ana switch ve erişim noktaları bir UPS'e bağlansın; bahçe için birden fazla erişim noktası aynı ağ adıyla (SSID) yayın yapsın; her istasyona Yönetim > İstasyonlar'dan yedek yazıcı tanımlansın.

## Teknoloji

| Katman | Seçim |
| --- | --- |
| Sunucu | Node.js 22, TypeScript, Fastify, WebSocket |
| Veritabanı | PostgreSQL 16 |
| İstemci | React, Vite, PWA |
| Ortak kod | `packages/shared` (tipler, yetkiler, para hesapları) |

Tutarlar kuruş cinsinden tam sayıdır (12,50 ₺ = 1250). Menü fiyatları KDV dahildir; her satırda KDV oranı ve tutarı ayrı saklanır. Kimlikler UUIDv7'dir.

## Kurulum (kafedeki mini PC, Ubuntu Server)

```bash
# 1. Gerekenler
sudo apt install -y postgresql
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
sudo npm install -g pnpm

# 2. Veritabanı
sudo -u postgres psql -c "CREATE USER marangoz WITH PASSWORD 'GÜÇLÜ-BİR-ŞİFRE';"
sudo -u postgres psql -c "CREATE DATABASE marangoz OWNER marangoz;"

# 3. Uygulama
cp .env.example .env      # DATABASE_URL içindeki şifreyi düzenleyin
pnpm install
pnpm build
pnpm db:seed              # yalnızca ilk kurulumda: örnek menü, masalar ve personel
pnpm menu:aktar ../../veri/menu.json   # kafenin gerçek menüsünü yükler (tekrar çalıştırılabilir; fiyatları günceller)
pnpm start                # http://<sunucu-ip>:8080
```

Sunucunun açılışta kendiliğinden başlaması ve çökerse yeniden başlaması için `deploy/marangoz-pos.service` dosyasındaki adımları izleyin.

Tabletlerde tarayıcıdan sunucunun adresini açıp "Ana ekrana ekle" ile uygulama gibi kullanabilirsiniz.

**Örnek veri PIN'leri** (ilk girişten sonra Yönetim > Personel ekranından değiştirin):
Yönetici 1234, Kasa 2222, Garson 1 1111, Garson 2 3333, Mutfak 4444.

## Geliştirme

```bash
pnpm dev          # sunucu :8080, web :5173 (API'ye vekil)
pnpm test         # gerçek PostgreSQL üzerinde entegrasyon testleri (marangoz_test veritabanı)
pnpm typecheck
```

Testler `TEST_DATABASE_URL` (varsayılan `postgres://marangoz:marangoz@localhost:5432/marangoz_test`) veritabanını her çalıştırmada sıfırlar.

## Roller

| Rol | Yapabildikleri |
| --- | --- |
| Garson | Adisyon açma, ürün ekleme, gönderilmemiş ürünü silme, masa taşıma/aktarma, ödeme alma, mutfak ekranı |
| Kasiyer | Garsonun yaptıkları + vardiya, kasa hareketleri, raporlar |
| Mutfak / Bar | Yalnızca istasyon ekranı |
| Yönetici | Her şey; iptal, ikram, indirim ve ödeme iptalini onaylar |

Mutfağa gönderilmiş ürünün iptali, ikram, indirim ve ödeme iptali yönetici yetkisi ister; garson bu işlemleri yöneticinin PIN'i ile onaylatabilir ve onaylayan kişi kayda geçer.

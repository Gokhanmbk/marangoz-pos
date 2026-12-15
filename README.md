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

## Muhasebe programı (apps/muhasebe)

POS'tan ayrı çalışan ikinci program. Aynı bilgisayarda, ayrı veritabanı (`marangoz_muhasebe`) ve ayrı adreste çalışır: `http://<sunucu-ip>:8090`. Yalnızca yönetici, muhasebeci ve mali müşavir kullanır. POS verisini **yalnızca okur**; POS muhasebeden habersiz çalışmaya devam eder.

Plan belgesi: "Marangoz Muhasebe: Claude ajanlı muhasebe programı planı" (Claude Docs).

**1. aşama (bu sürüm):**

- **Hesap planı:** Tekdüzen Hesap Planı'nın kafe için gereken bölümü; DenizBank, Garanti BBVA, Ziraat banka hesapları, Ödeal/DenizBank/Garanti/Ziraat POS alacak hesapları, %1/%10/%20 KDV'li satış ve KDV hesapları, kira-elektrik-su gibi gider alt hesapları. Yeni alt hesap ekranından eklenir.
- **Yevmiye fişleri:** her fiş önce *taslak* olur ve deftere girmez. Onaylanınca sıradaki yevmiye numarasını alır ve bir daha değiştirilemez (veritabanı tetikleyicisi). Düzeltme ters kayıtla yapılır. Borç ≠ alacak olan fiş kaydedilemez.
- **POS aktarımı:** kapanan her vardiya en çok üç fiş üretir: satış (tahsilat türüne göre 100/108/127/102/120 borç, KDV oranına göre 600 ve 391 alacak), kasa hareketleri (masraf 770.08, avans 196.01, bankaya yatırma, para girişi 331.01) ve kasa sayım farkı (197.01/397.01). Tahsilat satışla kuruşu kuruşuna tutuyorsa satış fişi kendiliğinden onaylanır (Ayarlar'dan kapatılabilir); diğerleri onay bekler. Kart tahsilatında hangi bankanın cihazı kullanıldığı POS'ta tutulmadığı için tutar 108.01'e yazılır; bankalara dağıtım banka mutabakatında yapılır.
- **Cariler:** tedarikçi ve müşteriler, vade, bakiye, ekstre.
- **Raporlar:** mizan (Excel'e aktarma), hesap ekstresi (büyük defter), yönetim amaçlı gelir tablosu, aylık KDV özeti.
- **Kullanıcılar:** Yönetici, Muhasebeci, Mali müşavir (salt okuma). Her işlem kim/ne zaman bilgisiyle değiştirilemez günlüğe yazılır; fişler sistem mi, kullanıcı mı, Claude mu tarafından hazırlandığını taşır.

**2. aşama: Claude ajanları** (menüde "Claude"). İlke: *Claude hazırlar, insan kesinleştirir.* Claude yalnızca okuyabilir ve taslak fiş hazırlayabilir; onay, silme, ayar, kullanıcı, e-Fatura, beyanname ve ödeme ona kapalıdır (`baglam.ts`). Claude, onu başlatan kişinin yetkisini de aşamaz (mali müşavirin sohbetinde taslak hazırlanmaz).

- **Belge okuma:** fatura/fiş fotoğrafı, PDF veya e-Fatura XML yüklenir. Claude belgeyi okur, alıcının biz olduğunu ve mükerrer kayıt olmadığını kontrol eder, cariyi ve hesapları seçer, gerekçesi ve "kontrol edin" notuyla bir taslak fiş bırakır. Belge değiştirilemez şekilde saklanır ve fişten açılabilir. Aynı belge numarasıyla ikinci fiş hazırlanamaz.
- **Kasa denetimi:** POS aktarımı ekranında her vardiya için "Claude ile denetle". Kasa farkı, iptal, ikram, indirim, ödeme iptali ve boş kapatılan masaları kişi bazında son 30 vardiyayla karşılaştırır, risk düzeyli kısa rapor yazar. Kayıt oluşturmaz.
- **Sohbet:** "Bu ay ne kadar kâr ettik?" gibi sorular; Claude rakamları araçlarla defterden okur. Kullanıcı açıkça isterse taslak fiş hazırlayabilir.
- **Maliyet ve günlük:** her çalışma model, token, maliyet (USD), çağrılan araçlar ve hazırlanan fişlerle kaydedilir. Ayarlar'dan ajanlar kapatılabilir ve aylık harcama sınırı (varsayılan 30 USD) konur.
- Model `claude-opus-5-5`; araçlar kafedeki bilgisayarda çalışır (Messages API, elle yazılmış ajan döngüsü, `apps/muhasebe/src/ajan`). Güvenlik sınıflandırıcısı bir isteği reddederse sunucu tarafı yedek modele düşülür.

Sonraki aşamalar: banka ekstresi mutabakatı, mali müşavir aylık paketi, Mikrogrup e-Fatura bağlantısı.

### Muhasebe kurulumu

POS kurulumundan sonra, aynı klasörde:

```bash
# 1. Muhasebe veritabanı (Windows'ta "SQL Shell (psql)" ile postgres kullanıcısı olarak)
CREATE DATABASE marangoz_muhasebe OWNER marangoz;

# 2. Önerilen: muhasebenin POS'u yalnızca okuyabileceği ayrı kullanıcı
CREATE USER marangoz_okuma WITH PASSWORD 'BAŞKA-BİR-ŞİFRE';
\c marangoz
GRANT USAGE ON SCHEMA public TO marangoz_okuma;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO marangoz_okuma;
ALTER DEFAULT PRIVILEGES FOR ROLE marangoz IN SCHEMA public GRANT SELECT ON TABLES TO marangoz_okuma;

# 3. .env dosyasına ekleyin (.env.example'da örneği var)
MUHASEBE_DATABASE_URL=postgres://marangoz:ŞİFRE@localhost:5432/marangoz_muhasebe
POS_OKUMA_DATABASE_URL=postgres://marangoz_okuma:BAŞKA-BİR-ŞİFRE@localhost:5432/marangoz

# 4. Derleyip başlatın (POS ile birlikte açık kalmalı)
pnpm build
pnpm muhasebe:start      # http://<sunucu-ip>:8090
```

**Claude'u bağlamak:** [Anthropic Console](https://console.anthropic.com)'da bir API anahtarı oluşturun ve `.env` dosyasına `ANTHROPIC_API_KEY=...` satırı olarak ekleyip muhasebeyi yeniden başlatın. Anahtar yalnızca bu dosyada durur; ekranda, veritabanında veya günlüklerde görünmez. Ayarlar > Claude ajanları bölümünde "Bağlı" yazmalıdır.

İlk açılışta ekran yönetici hesabını oluşturmanızı ister. Diğer kullanıcılar (muhasebeci, mali müşavir) Ayarlar > Kullanıcılar'dan eklenir. Windows'ta muhasebenin de bilgisayar açılınca başlaması için POS'u başlatan dosyanın yanına `pnpm muhasebe:start` çalıştıran ikinci bir başlatma kaydı eklenmelidir.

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
pnpm test         # gerçek PostgreSQL üzerinde entegrasyon testleri (marangoz_test ve marangoz_muhasebe_test)
pnpm typecheck
```

Testler `TEST_DATABASE_URL` (varsayılan `postgres://marangoz:marangoz@localhost:5432/marangoz_test`) ve `MUHASEBE_TEST_DATABASE_URL` (varsayılan `.../marangoz_muhasebe_test`) veritabanlarını her çalıştırmada sıfırlar. `pnpm dev` muhasebeyi de açar: sunucu :8090, ekran :5174.

## Roller

| Rol | Yapabildikleri |
| --- | --- |
| Garson | Adisyon açma, ürün ekleme, gönderilmemiş ürünü silme, masa taşıma/aktarma, ödeme alma, mutfak ekranı |
| Kasiyer | Garsonun yaptıkları + vardiya, kasa hareketleri, raporlar |
| Mutfak / Bar | Yalnızca istasyon ekranı |
| Yönetici | Her şey; iptal, ikram, indirim ve ödeme iptalini onaylar |

Mutfağa gönderilmiş ürünün iptali, ikram, indirim ve ödeme iptali yönetici yetkisi ister; garson bu işlemleri yöneticinin PIN'i ile onaylatabilir ve onaylayan kişi kayda geçer.

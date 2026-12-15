import type { HesapTuru } from '@marangoz/shared';
import type { Db } from './db';

/**
 * Tekdüzen Hesap Planı'nın bir kafe için gereken bölümü ve programın kullandığı alt hesaplar.
 * Kullanıcı yeni alt hesap ekleyebilir; bu liste yalnızca eksik olanları ekler, mevcutları değiştirmez.
 * [kod, ad, tür]
 */
const HESAPLAR: Array<[string, string, HesapTuru]> = [
  // 1 Dönen varlıklar
  ['100', 'Kasa', 'aktif'],
  ['100.01', 'Merkez Kasa (TL)', 'aktif'],
  ['101', 'Alınan Çekler', 'aktif'],
  ['102', 'Bankalar', 'aktif'],
  ['102.01', 'DenizBank Vadesiz TL', 'aktif'],
  ['102.02', 'Garanti BBVA Vadesiz TL', 'aktif'],
  ['102.03', 'Ziraat Bankası Vadesiz TL', 'aktif'],
  ['108', 'Diğer Hazır Değerler', 'aktif'],
  ['108.01', 'Kredi Kartı Tahsilatları (Bankası Belirlenmemiş)', 'aktif'],
  ['108.02', 'Ödeal POS Alacakları', 'aktif'],
  ['108.03', 'DenizBank POS Alacakları', 'aktif'],
  ['108.04', 'Garanti BBVA POS Alacakları', 'aktif'],
  ['108.05', 'Ziraat Bankası POS Alacakları', 'aktif'],
  ['120', 'Alıcılar', 'aktif'],
  ['120.01', 'Perakende Cari Müşteriler', 'aktif'],
  ['127', 'Diğer Ticari Alacaklar', 'aktif'],
  ['127.01', 'Yemek Kartı Şirketlerinden Alacaklar', 'aktif'],
  ['136', 'Diğer Çeşitli Alacaklar', 'aktif'],
  ['150', 'İlk Madde ve Malzeme', 'aktif'],
  ['153', 'Ticari Mallar', 'aktif'],
  ['159', 'Verilen Sipariş Avansları', 'aktif'],
  ['180', 'Gelecek Aylara Ait Giderler', 'aktif'],
  ['190', 'Devreden KDV', 'aktif'],
  ['191', 'İndirilecek KDV', 'aktif'],
  ['191.01', 'İndirilecek KDV %1', 'aktif'],
  ['191.10', 'İndirilecek KDV %10', 'aktif'],
  ['191.20', 'İndirilecek KDV %20', 'aktif'],
  ['193', 'Peşin Ödenen Vergiler ve Fonlar', 'aktif'],
  ['195', 'İş Avansları', 'aktif'],
  ['196', 'Personel Avansları', 'aktif'],
  ['196.01', 'Kasadan Verilen Personel Avansları', 'aktif'],
  ['197', 'Sayım ve Tesellüm Noksanları', 'aktif'],
  ['197.01', 'Kasa Sayım Noksanı', 'aktif'],
  ['197.02', 'POS Mutabakat Farkı (İncelenecek)', 'aktif'],
  // 2 Duran varlıklar
  ['253', 'Tesis, Makine ve Cihazlar', 'aktif'],
  ['255', 'Demirbaşlar', 'aktif'],
  ['257', 'Birikmiş Amortismanlar (-)', 'aktif'],
  ['264', 'Özel Maliyetler', 'aktif'],
  ['268', 'Birikmiş Amortismanlar (Özel Maliyetler) (-)', 'aktif'],
  // 3 Kısa vadeli yabancı kaynaklar
  ['300', 'Banka Kredileri', 'pasif'],
  ['309', 'Diğer Mali Borçlar (Kredi Kartı Borçları)', 'pasif'],
  ['320', 'Satıcılar', 'pasif'],
  ['320.01', 'Yurt İçi Satıcılar', 'pasif'],
  ['331', 'Ortaklara Borçlar', 'pasif'],
  ['331.01', 'Ortaktan Kasaya Para Girişleri', 'pasif'],
  ['335', 'Personele Borçlar', 'pasif'],
  ['360', 'Ödenecek Vergi ve Fonlar', 'pasif'],
  ['361', 'Ödenecek Sosyal Güvenlik Kesintileri', 'pasif'],
  ['391', 'Hesaplanan KDV', 'pasif'],
  ['391.01', 'Hesaplanan KDV %1', 'pasif'],
  ['391.10', 'Hesaplanan KDV %10', 'pasif'],
  ['391.20', 'Hesaplanan KDV %20', 'pasif'],
  ['397', 'Sayım ve Tesellüm Fazlaları', 'pasif'],
  ['397.01', 'Kasa Sayım Fazlası', 'pasif'],
  ['397.02', 'POS Mutabakat Farkı (İncelenecek)', 'pasif'],
  // 5 Öz kaynaklar
  ['500', 'Sermaye', 'pasif'],
  ['570', 'Geçmiş Yıllar Kârları', 'pasif'],
  ['580', 'Geçmiş Yıllar Zararları (-)', 'pasif'],
  ['590', 'Dönem Net Kârı', 'pasif'],
  ['591', 'Dönem Net Zararı (-)', 'pasif'],
  // 6 Gelir tablosu
  ['600', 'Yurt İçi Satışlar', 'gelir'],
  ['600.00', 'Yurt İçi Satışlar %0 KDV', 'gelir'],
  ['600.01', 'Yurt İçi Satışlar %1 KDV', 'gelir'],
  ['600.10', 'Yurt İçi Satışlar %10 KDV', 'gelir'],
  ['600.20', 'Yurt İçi Satışlar %20 KDV', 'gelir'],
  ['602', 'Diğer Gelirler', 'gelir'],
  ['610', 'Satıştan İadeler (-)', 'gider'],
  ['611', 'Satış İskontoları (-)', 'gider'],
  ['621', 'Satılan Ticari Mallar Maliyeti (-)', 'gider'],
  ['622', 'Satılan Hizmet Maliyeti (-)', 'gider'],
  ['642', 'Faiz Gelirleri', 'gelir'],
  ['649', 'Diğer Olağan Gelir ve Kârlar', 'gelir'],
  ['653', 'Komisyon Giderleri (-)', 'gider'],
  ['659', 'Diğer Olağan Gider ve Zararlar (-)', 'gider'],
  ['679', 'Diğer Olağan Dışı Gelir ve Kârlar', 'gelir'],
  ['689', 'Diğer Olağan Dışı Gider ve Zararlar (-)', 'gider'],
  // 7 Maliyet hesapları (7/A)
  ['710', 'Direkt İlk Madde ve Malzeme Giderleri', 'gider'],
  ['760', 'Pazarlama, Satış ve Dağıtım Giderleri', 'gider'],
  ['770', 'Genel Yönetim Giderleri', 'gider'],
  ['770.01', 'Kira Giderleri', 'gider'],
  ['770.02', 'Elektrik Giderleri', 'gider'],
  ['770.03', 'Su Giderleri', 'gider'],
  ['770.04', 'Doğalgaz Giderleri', 'gider'],
  ['770.05', 'İnternet ve Telefon Giderleri', 'gider'],
  ['770.06', 'Personel Ücretleri', 'gider'],
  ['770.07', 'SGK İşveren Payı', 'gider'],
  ['770.08', 'Kasadan Ödenen Küçük Giderler', 'gider'],
  ['770.09', 'Temizlik ve Sarf Malzemeleri', 'gider'],
  ['770.10', 'Bakım ve Onarım Giderleri', 'gider'],
  ['770.11', 'Muhasebe ve Müşavirlik Giderleri', 'gider'],
  ['770.12', 'Banka ve POS Komisyonları', 'gider'],
  ['770.99', 'Diğer Genel Yönetim Giderleri', 'gider'],
  ['780', 'Finansman Giderleri', 'gider'],
];

function ustKod(kod: string): string | null {
  const i = kod.lastIndexOf('.');
  return i < 0 ? null : kod.slice(0, i);
}

/** Eksik hesapları ekler, eklenen sayısını döndürür. */
export async function hesapPlaniniYukle(db: Db): Promise<number> {
  let eklenen = 0;
  for (const [kod, ad, tur] of HESAPLAR) {
    const r = await db.query(`INSERT INTO hesaplar (kod, ad, ust_kod, tur) VALUES ($1,$2,$3,$4) ON CONFLICT (kod) DO NOTHING`, [
      kod,
      ad,
      ustKod(kod),
      tur,
    ]);
    eklenen += r.rowCount ?? 0;
  }
  return eklenen;
}

export { ustKod };

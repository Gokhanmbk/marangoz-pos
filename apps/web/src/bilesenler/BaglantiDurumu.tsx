import { useEffect, useState } from 'react';
import { tl, type YazdirmaDurumu } from '@marangoz/shared';
import { api, canli } from '../api';
import { gidenKutusu, useGidenKutusu } from '../gidenKutusu';
import { saat, useCanliBaglanti, useKaynak } from '../kancalar';
import { useOturum } from '../Uygulama';
import { useBildir } from './Bildirim';
import { useIslem } from './Islem';
import { Modal } from './Modal';

/**
 * Üst çubuktaki bağlantı göstergesi: sunucu bağlantısı, tablette bekleyen siparişler ve
 * yazıcısı yanıt vermediği için sırada bekleyen fişler. Dokununca ayrıntı açılır.
 */
export function BaglantiDurumu() {
  const bagli = useCanliBaglanti();
  const bekleyenler = useGidenKutusu();
  const bildir = useBildir();
  const { veri: kuyruk } = useKaynak<YazdirmaDurumu>('/yazdirma/durum', (o) => o.tip === 'yazdirma' || o.tip === 'yazici_hatasi');
  const [acik, setAcik] = useState(false);

  useEffect(() => {
    gidenKutusu.baslat();
    const b1 = gidenKutusu.sonuclariDinle((s, ok) =>
      ok ? bildir(`${s.baslik}: bekleyen sipariş gönderildi`, 'basari') : bildir(`${s.baslik}: sipariş gönderilemedi (${s.hata})`, 'hata'),
    );
    const b2 = canli.dinle((o) => {
      if (o.tip === 'yazici_hatasi') bildir(o.mesaj, o.duzeldi ? 'basari' : 'hata');
    });
    return () => {
      b1();
      b2();
    };
  }, [bildir]);

  const fis = kuyruk?.bekleyen ?? 0;
  const sorun = !bagli || bekleyenler.length > 0 || fis > 0;
  const etiket = !bagli
    ? 'Bağlantı yok'
    : bekleyenler.length > 0
      ? `${bekleyenler.length} sipariş bekliyor`
      : fis > 0
        ? `${fis} fiş basılamadı`
        : 'Bağlı';

  return (
    <>
      <button
        className={`baglanti ${sorun ? 'kapali' : 'acik'}`}
        onClick={() => setAcik(true)}
        title="Bağlantı ve yazıcı durumu"
      >
        {etiket}
      </button>
      {acik && <Ayrinti kapat={() => setAcik(false)} bagli={bagli} kuyruk={kuyruk} />}
    </>
  );
}

function Ayrinti(p: { kapat: () => void; bagli: boolean; kuyruk: YazdirmaDurumu | null }) {
  const bekleyenler = useGidenKutusu();
  const { yetkili } = useOturum();
  const islem = useIslem();
  return (
    <Modal baslik="Bağlantı durumu" kapat={p.kapat} genis>
      <section className="durum-bolum">
        <h3>Sunucu</h3>
        <p>
          {p.bagli
            ? 'Bu tablet kafe sunucusuna bağlı. İnternet gerekmez; her şey kafenin iç ağında çalışır.'
            : 'Bu tablet şu an kafe sunucusuna ulaşamıyor. Wi-Fi bağlantısını kontrol edin. Bu sırada girilen siparişler tablette saklanır ve bağlantı gelince kendiliğinden gönderilir.'}
        </p>
      </section>

      <section className="durum-bolum">
        <h3>Tablette bekleyen siparişler</h3>
        {bekleyenler.length === 0 ? (
          <p className="soluk">Bekleyen sipariş yok.</p>
        ) : (
          bekleyenler.map((b) => (
            <div key={b.istek_id} className={`bekleyen-kart ${b.hata ? 'hatali' : ''}`}>
              <div>
                <strong>{b.baslik}</strong> · {saat(new Date(b.zaman).toISOString())}
                <div className="soluk">
                  {b.ozet.map((k) => `${k.miktar} × ${k.ad}`).join(', ')} · {tl(b.ozet.reduce((t, k) => t + k.tutar, 0))}
                </div>
                {b.hata && <div className="hata-metni">Gönderilemedi: {b.hata}</div>}
              </div>
              <div className="dugmeler">
                <button className="dugme" onClick={() => gidenKutusu.yenidenDene(b.istek_id)}>
                  Tekrar dene
                </button>
                <button
                  className="dugme kirmizi"
                  onClick={() => confirm('Bu sipariş silinsin mi? Mutfağa hiç gitmeyecek.') && gidenKutusu.sil(b.istek_id)}
                >
                  Sil
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      <section className="durum-bolum">
        <h3>Yazıcılar</h3>
        {!p.kuyruk || p.kuyruk.bekleyen === 0 ? (
          <p className="soluk">Tüm fişler basıldı.</p>
        ) : (
          p.kuyruk.istasyonlar.map((i) => (
            <div key={i.istasyon_id} className="bekleyen-kart hatali">
              <div>
                <strong>{i.istasyon_adi}</strong>: {i.bekleyen} fiş sırada (ilki {saat(i.en_eski)})
                <div className="soluk">
                  Yazıcı açılınca sırasıyla, kendiliğinden basılacak. Siparişler bu arada mutfak ekranında görünür.
                </div>
              </div>
              <div className="dugmeler">
                <button className="dugme" onClick={() => islem(() => api.post('/yazdirma/dene'))}>
                  Şimdi dene
                </button>
                {yetkili('vardiya.yonet') && (
                  <button
                    className="dugme kirmizi"
                    onClick={() =>
                      confirm(`${i.istasyon_adi} için bekleyen ${i.bekleyen} fiş iptal edilsin mi? Yazıcı açılınca basılmayacak.`) &&
                      islem(() => api.post(`/yazdirma/${i.istasyon_id}/iptal`), 'Fişler iptal edildi')
                    }
                  >
                    Fişleri iptal et
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </section>
    </Modal>
  );
}

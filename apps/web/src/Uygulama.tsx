import { createContext, useContext, useEffect, useState } from 'react';
import type { Personel, Yetki } from '@marangoz/shared';
import { api, canli, oturumDusunce, token } from './api';
import { BildirimSaglayici } from './bilesenler/Bildirim';
import { IslemSaglayici } from './bilesenler/Islem';
import { useCanliBaglanti } from './kancalar';
import { Giris } from './ekranlar/Giris';
import { Salon } from './ekranlar/Salon';
import { AdisyonEkrani } from './ekranlar/AdisyonEkrani';
import { Mutfak } from './ekranlar/Mutfak';
import { Kasa } from './ekranlar/Kasa';
import { Yonetim } from './ekranlar/Yonetim';

export type Sayfa = { ad: 'salon' } | { ad: 'adisyon'; id: string } | { ad: 'mutfak' } | { ad: 'kasa' } | { ad: 'yonetim' };

interface OturumBaglami {
  personel: Personel;
  yetkili: (y: Yetki) => boolean;
  git: (s: Sayfa) => void;
}

const Oturum = createContext<OturumBaglami>(null as any);
export const useOturum = () => useContext(Oturum);

export function Uygulama() {
  return (
    <BildirimSaglayici>
      <IslemSaglayici>
        <Kabuk />
      </IslemSaglayici>
    </BildirimSaglayici>
  );
}

function Kabuk() {
  const [personel, setPersonel] = useState<Personel | null>(null);
  const [yukleniyor, setYukleniyor] = useState(!!token.al());
  const [sayfa, setSayfa] = useState<Sayfa>({ ad: 'salon' });
  const bagli = useCanliBaglanti();

  const oturumuKapat = () => {
    token.yaz(null);
    canli.durdur();
    setPersonel(null);
  };

  useEffect(() => {
    oturumDusunce(oturumuKapat);
    if (!token.al()) return;
    api
      .get<Personel>('/oturum/ben')
      .then((p) => girisYapildi(p))
      .catch(() => oturumuKapat())
      .finally(() => setYukleniyor(false));
  }, []);

  const girisYapildi = (p: Personel) => {
    setPersonel(p);
    canli.baslat();
    setSayfa(p.rol === 'mutfak' ? { ad: 'mutfak' } : { ad: 'salon' });
  };

  const cikis = async () => {
    await api.post('/oturum/cikis').catch(() => {});
    oturumuKapat();
  };

  if (yukleniyor) return <div className="ortala">Yükleniyor…</div>;
  if (!personel) return <Giris girisYapildi={girisYapildi} />;

  const yetkili = (y: Yetki) => personel.yetkiler.includes(y);
  const sekmeler: { ad: Sayfa['ad']; etiket: string; goster: boolean }[] = [
    { ad: 'salon', etiket: 'Salon', goster: yetkili('adisyon.ac') },
    { ad: 'mutfak', etiket: 'Mutfak / Bar', goster: yetkili('mutfak.gor') },
    { ad: 'kasa', etiket: 'Kasa', goster: yetkili('vardiya.yonet') || yetkili('rapor.gor') },
    { ad: 'yonetim', etiket: 'Yönetim', goster: yetkili('yonetim') },
  ];
  const aktifSekme = sayfa.ad === 'adisyon' ? 'salon' : sayfa.ad;

  return (
    <Oturum.Provider value={{ personel, yetkili, git: setSayfa }}>
      <div className="kabuk">
        <header className="ust-bar">
          <div className="marka">
            <img src="/logo.svg" alt="" />
            <span>Marangoz Bahçe Kafe</span>
          </div>
          <nav className="sekmeler">
            {sekmeler
              .filter((s) => s.goster)
              .map((s) => (
                <button
                  key={s.ad}
                  className={`sekme ${aktifSekme === s.ad ? 'aktif' : ''}`}
                  onClick={() => setSayfa({ ad: s.ad } as Sayfa)}
                >
                  {s.etiket}
                </button>
              ))}
          </nav>
          <div className="kullanici">
            <span className={`baglanti ${bagli ? 'acik' : 'kapali'}`} title={bagli ? 'Sunucuya bağlı' : 'Sunucu bağlantısı yok'}>
              {bagli ? 'Bağlı' : 'Bağlantı yok'}
            </span>
            <span className="kullanici-ad">{personel.ad}</span>
            <button className="dugme hayalet" onClick={cikis}>
              Çıkış
            </button>
          </div>
        </header>
        <main className="icerik">
          {sayfa.ad === 'salon' && <Salon />}
          {sayfa.ad === 'adisyon' && <AdisyonEkrani key={sayfa.id} adisyonId={sayfa.id} />}
          {sayfa.ad === 'mutfak' && <Mutfak />}
          {sayfa.ad === 'kasa' && <Kasa />}
          {sayfa.ad === 'yonetim' && <Yonetim />}
        </main>
      </div>
    </Oturum.Provider>
  );
}

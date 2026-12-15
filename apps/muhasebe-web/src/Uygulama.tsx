import { useEffect, useState } from 'react';
import type { MuhasebeKullanici } from '@marangoz/shared';
import { MUHASEBE_ROL_ADLARI } from '@marangoz/shared';
import { api, oturumDusunce, token } from './api';
import { BildirimSaglayici, OturumBaglami, useVeri, useYetki } from './ortak';
import { Giris } from './ekranlar/Giris';
import { Ozet } from './ekranlar/Ozet';
import { Fisler } from './ekranlar/Fisler';
import { FisFormu } from './ekranlar/FisFormu';
import { Pos } from './ekranlar/Pos';
import { Cariler } from './ekranlar/Cariler';
import { HesapPlani } from './ekranlar/HesapPlani';
import { Raporlar } from './ekranlar/Raporlar';
import { Ayarlar } from './ekranlar/Ayarlar';
import { Claude } from './ekranlar/Claude';

/** Basit adres çubuğu yönlendirmesi: #/fisler?durum=taslak */
function useRota(): [string, URLSearchParams] {
  const oku = () => {
    const [yol, sorgu] = (location.hash.slice(1) || '/').split('?');
    return [yol, new URLSearchParams(sorgu)] as [string, URLSearchParams];
  };
  const [r, setR] = useState(oku);
  useEffect(() => {
    const d = () => setR(oku());
    window.addEventListener('hashchange', d);
    return () => window.removeEventListener('hashchange', d);
  }, []);
  return r;
}

export const git = (yol: string) => (location.hash = yol);

export function Uygulama() {
  const [kullanici, setKullanici] = useState<MuhasebeKullanici | null | undefined>(undefined);

  useEffect(() => {
    oturumDusunce(() => {
      token.yaz(null);
      setKullanici(null);
    });
    if (!token.al()) return setKullanici(null);
    api
      .get<MuhasebeKullanici>('/oturum/ben')
      .then(setKullanici)
      .catch(() => setKullanici(null));
  }, []);

  if (kullanici === undefined) return <div className="ortala">Yükleniyor…</div>;
  return (
    <BildirimSaglayici>
      {kullanici ? (
        <OturumBaglami.Provider value={kullanici}>
          <Kabuk
            kullanici={kullanici}
            cikis={async () => {
              await api.post('/oturum/cikis').catch(() => {});
              token.yaz(null);
              setKullanici(null);
            }}
          />
        </OturumBaglami.Provider>
      ) : (
        <Giris girildi={setKullanici} />
      )}
    </BildirimSaglayici>
  );
}

const MENU: Array<[string, string]> = [
  ['/', 'Özet'],
  ['/onay', 'Onay bekleyenler'],
  ['/fisler', 'Yevmiye fişleri'],
  ['/claude', 'Claude'],
  ['/pos', 'POS aktarımı'],
  ['/cariler', 'Cariler'],
  ['/hesaplar', 'Hesap planı'],
  ['/raporlar', 'Raporlar'],
  ['/ayarlar', 'Ayarlar'],
];

function Kabuk({ kullanici, cikis }: { kullanici: MuhasebeKullanici; cikis: () => void }) {
  const [yol, sorgu] = useRota();
  const yazabilir = useYetki('defter.yaz');
  // Onay sayısı menüde rozet olarak görünür; ekran değiştikçe tazelenir
  const ozet = useVeri<{ onay_bekleyen: number }>(`/ozet?_=${yol}`);

  let ekran;
  if (yol === '/') ekran = <Ozet />;
  else if (yol === '/onay') ekran = <Fisler onayModu />;
  else if (yol === '/fisler') ekran = <Fisler />;
  else if (yol === '/fis/yeni') ekran = <FisFormu />;
  else if (yol.startsWith('/fis/duzelt/')) ekran = <FisFormu id={yol.split('/')[3]} />;
  else if (yol === '/pos') ekran = <Pos />;
  else if (yol === '/claude') ekran = <Claude sekme={sorgu.get('sekme') ?? 'belge'} />;
  else if (yol === '/cariler') ekran = <Cariler />;
  else if (yol === '/hesaplar') ekran = <HesapPlani />;
  else if (yol === '/raporlar') ekran = <Raporlar sekme={sorgu.get('sekme') ?? 'mizan'} kod={sorgu.get('kod') ?? ''} />;
  else if (yol === '/ayarlar') ekran = <Ayarlar />;
  else ekran = <div className="soluk">Sayfa bulunamadı</div>;

  const aktifMenu = yol.startsWith('/fis') ? '/fisler' : yol;

  return (
    <div className="kabuk">
      <nav className="yan-menu">
        <div className="marka">
          <img src="/logo.svg" alt="" />
          <div>
            <strong>Marangoz</strong>
            <span>Muhasebe</span>
          </div>
        </div>
        {yazabilir && (
          <a className="dugme ana tam" href="#/fis/yeni">
            + Yeni fiş
          </a>
        )}
        <ul>
          {MENU.map(([h, ad]) => (
            <li key={h}>
              <a href={`#${h}`} className={aktifMenu === h ? 'secili' : ''}>
                {ad}
                {h === '/onay' && !!ozet.veri?.onay_bekleyen && <span className="sayac">{ozet.veri.onay_bekleyen}</span>}
              </a>
            </li>
          ))}
        </ul>
        <div className="kullanici">
          <div>
            <strong>{kullanici.ad}</strong>
            <span>{MUHASEBE_ROL_ADLARI[kullanici.rol]}</span>
          </div>
          <button className="dugme hayalet kucuk" onClick={cikis}>
            Çıkış
          </button>
        </div>
      </nav>
      <main className="icerik">{ekran}</main>
    </div>
  );
}

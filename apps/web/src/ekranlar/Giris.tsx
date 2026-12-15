import { useEffect, useState } from 'react';
import { ROL_ADLARI, type GirisCevabi, type Personel, type Rol } from '@marangoz/shared';
import { api, IstekHatasi, token } from '../api';
import { Tuslar } from '../bilesenler/Tuslar';

export function Giris({ girisYapildi }: { girisYapildi: (p: Personel) => void }) {
  const [liste, setListe] = useState<{ id: string; ad: string; rol: Rol }[] | null>(null);
  const [secili, setSecili] = useState<{ id: string; ad: string } | null>(null);
  const [pin, setPin] = useState('');
  const [hata, setHata] = useState<string | null>(null);
  const [bekliyor, setBekliyor] = useState(false);

  useEffect(() => {
    api
      .get<typeof liste>('/oturum/personeller')
      .then(setListe)
      .catch((e) => setHata(e.message));
  }, []);

  const gir = async (p = pin) => {
    if (!secili || p.length < 4) return;
    setBekliyor(true);
    try {
      const r = await api.post<GirisCevabi>('/oturum/giris', { personel_id: secili.id, pin: p });
      token.yaz(r.token);
      girisYapildi(r.personel);
    } catch (e) {
      setHata(e instanceof IstekHatasi ? e.message : 'Giriş yapılamadı');
      setPin('');
    } finally {
      setBekliyor(false);
    }
  };

  return (
    <div className="giris">
      <div className="giris-kart">
        <div className="giris-marka">
          <img src="/logo.svg" alt="" />
          <h1>Marangoz Bahçe Kafe</h1>
        </div>
        {!secili ? (
          <>
            <p className="aciklama">Adınızı seçin</p>
            {hata && <p className="hata-metni">{hata}</p>}
            <div className="personel-izgara">
              {liste?.map((p) => (
                <button
                  key={p.id}
                  className="personel-dugme"
                  onClick={() => {
                    setSecili(p);
                    setHata(null);
                  }}
                >
                  <strong>{p.ad}</strong>
                  <small>{ROL_ADLARI[p.rol]}</small>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <p className="aciklama">
              <strong>{secili.ad}</strong> için PIN girin
            </p>
            <div className="pin-noktalar">{pin.replace(/./g, '●') || ' '}</div>
            {hata && <p className="hata-metni">{hata}</p>}
            <Tuslar
              deger={pin}
              azami={6}
              degistir={(d) => {
                setPin(d);
                setHata(null);
              }}
            />
            <div className="satir-dugmeler">
              <button
                className="dugme"
                onClick={() => {
                  setSecili(null);
                  setPin('');
                  setHata(null);
                }}
              >
                Geri
              </button>
              <button className="dugme ana" disabled={pin.length < 4 || bekliyor} onClick={() => gir()}>
                Giriş
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

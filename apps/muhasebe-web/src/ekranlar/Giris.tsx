import { useEffect, useState, type FormEvent } from 'react';
import type { MuhasebeKullanici } from '@marangoz/shared';
import { api, token } from '../api';

export function Giris({ girildi }: { girildi: (k: MuhasebeKullanici) => void }) {
  const [kurulum, setKurulum] = useState<boolean | null>(null);
  const [ad, setAd] = useState('');
  const [kullaniciAdi, setKullaniciAdi] = useState('');
  const [sifre, setSifre] = useState('');
  const [sifre2, setSifre2] = useState('');
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);

  useEffect(() => {
    api
      .get<{ gerekli: boolean }>('/kurulum')
      .then((r) => setKurulum(r.gerekli))
      .catch((e) => setHata(e.message));
  }, []);

  const gonder = async (e: FormEvent) => {
    e.preventDefault();
    setHata(null);
    if (kurulum && sifre !== sifre2) return setHata('Şifreler aynı değil');
    setMesgul(true);
    try {
      const r = kurulum
        ? await api.post<{ token: string; kullanici: MuhasebeKullanici }>('/kurulum', { ad, kullanici_adi: kullaniciAdi, sifre })
        : await api.post<{ token: string; kullanici: MuhasebeKullanici }>('/oturum/giris', { kullanici_adi: kullaniciAdi, sifre });
      token.yaz(r.token);
      girildi(r.kullanici);
    } catch (e: any) {
      setHata(e.message);
    } finally {
      setMesgul(false);
    }
  };

  return (
    <div className="giris-zemin">
      <form className="giris-kart" onSubmit={gonder}>
        <img src="/logo.svg" alt="" className="giris-logo" />
        <h1>Marangoz Muhasebe</h1>
        {kurulum && <p className="soluk">İlk kurulum: yönetici hesabını oluşturun. Bu hesapla diğer kullanıcıları ekleyebilirsiniz.</p>}
        {kurulum && (
          <label>
            Adınız
            <input value={ad} onChange={(e) => setAd(e.target.value)} required autoFocus />
          </label>
        )}
        <label>
          Kullanıcı adı
          <input value={kullaniciAdi} onChange={(e) => setKullaniciAdi(e.target.value)} autoComplete="username" required autoFocus={!kurulum} />
        </label>
        <label>
          Şifre
          <input type="password" value={sifre} onChange={(e) => setSifre(e.target.value)} autoComplete={kurulum ? 'new-password' : 'current-password'} required />
        </label>
        {kurulum && (
          <label>
            Şifre (tekrar)
            <input type="password" value={sifre2} onChange={(e) => setSifre2(e.target.value)} autoComplete="new-password" required />
          </label>
        )}
        {hata && <div className="uyari hata">{hata}</div>}
        <button className="dugme ana tam" disabled={mesgul || kurulum === null}>
          {kurulum ? 'Hesabı oluştur' : 'Giriş yap'}
        </button>
      </form>
    </div>
  );
}

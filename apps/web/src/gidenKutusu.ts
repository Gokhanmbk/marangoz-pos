import { useEffect, useState } from 'react';
import { api, canli, IstekHatasi, token } from './api';

/**
 * Tabletin giden kutusu: Wi-Fi koptuğu için sunucuya ulaşamayan siparişler burada
 * (tarayıcının kalıcı hafızasında) saklanır ve bağlantı gelince kendiliğinden gönderilir.
 * Tablet kapanıp açılsa bile kaybolmaz. Her sipariş kendi istek kimliğiyle gider;
 * sunucu aynı siparişi iki kez işlemez.
 */
export interface BekleyenSiparis {
  istek_id: string;
  adisyon_id: string;
  baslik: string;
  /** /adisyonlar/:id/satirlar gövdesi */
  govde: { gonder: boolean; kalemler: unknown[] };
  /** Ekranda göstermek için */
  ozet: { ad: string; miktar: number; tutar: number }[];
  /** Siparişi giren garsonun oturumu: sipariş onun adına kaydedilir */
  token: string;
  zaman: number;
  /** Sunucu siparişi reddettiyse (örn. hesap kapanmış) nedeni; bu durumda kendiliğinden denenmez */
  hata?: string;
}

const ANAHTAR = 'marangoz.gidenKutusu';
type Dinleyici = (liste: BekleyenSiparis[]) => void;
type SonucDinleyici = (s: BekleyenSiparis, basarili: boolean) => void;

class GidenKutusu {
  private dinleyiciler = new Set<Dinleyici>();
  private sonucDinleyicileri = new Set<SonucDinleyici>();
  private gonderiliyor = false;
  private zamanlayici: number | undefined;

  liste(): BekleyenSiparis[] {
    try {
      return JSON.parse(localStorage.getItem(ANAHTAR) ?? '[]');
    } catch {
      return [];
    }
  }

  private yaz(l: BekleyenSiparis[]) {
    localStorage.setItem(ANAHTAR, JSON.stringify(l));
    this.dinleyiciler.forEach((d) => d(l));
  }

  ekle(s: Omit<BekleyenSiparis, 'token' | 'zaman'>) {
    this.yaz([...this.liste(), { ...s, token: token.al() ?? '', zaman: Date.now() }]);
    this.planla(3000);
  }

  sil(istekId: string) {
    this.yaz(this.liste().filter((s) => s.istek_id !== istekId));
  }

  /** Reddedilmiş bir siparişi yeniden dener */
  yenidenDene(istekId: string) {
    this.yaz(this.liste().map((s) => (s.istek_id === istekId ? { ...s, hata: undefined } : s)));
    void this.gonder();
  }

  dinle(d: Dinleyici) {
    this.dinleyiciler.add(d);
    return () => void this.dinleyiciler.delete(d);
  }

  sonuclariDinle(d: SonucDinleyici) {
    this.sonucDinleyicileri.add(d);
    return () => void this.sonucDinleyicileri.delete(d);
  }

  private planla(ms: number) {
    clearTimeout(this.zamanlayici);
    if (this.liste().some((s) => !s.hata)) this.zamanlayici = window.setTimeout(() => void this.gonder(), ms);
  }

  /** Bekleyen siparişleri sırayla gönderir; ağ yoksa birkaç saniye sonra yine dener */
  async gonder() {
    if (this.gonderiliyor) return;
    this.gonderiliyor = true;
    try {
      for (const s of this.liste()) {
        if (s.hata) continue;
        try {
          await api.post(`/adisyonlar/${s.adisyon_id}/satirlar`, s.govde, { istekId: s.istek_id, token: s.token || undefined, deneme: 0 });
          this.sil(s.istek_id);
          this.sonucDinleyicileri.forEach((d) => d(s, true));
        } catch (e) {
          if (e instanceof IstekHatasi && e.durum !== 0) {
            const hata = e.durum === 401 ? 'Oturum süresi dolmuş; yeniden giriş yapıp tekrar deneyin' : e.message;
            this.yaz(this.liste().map((x) => (x.istek_id === s.istek_id ? { ...x, hata } : x)));
            this.sonucDinleyicileri.forEach((d) => d({ ...s, hata }, false));
            continue;
          }
          break; // ağ hâlâ yok: sırayı koru, sonra tekrar dene
        }
      }
    } finally {
      this.gonderiliyor = false;
      this.planla(4000);
    }
  }

  private basladi = false;

  /** Uygulama boyunca bir kez çalışır (bileşen yeniden bağlansa da dinleyiciler çoğalmaz) */
  baslat() {
    if (this.basladi) return;
    this.basladi = true;
    canli.baglantiyiDinle((bagli) => bagli && void this.gonder());
    window.addEventListener('online', () => void this.gonder());
    void this.gonder();
  }
}

export const gidenKutusu = new GidenKutusu();

export function useGidenKutusu() {
  const [liste, setListe] = useState(() => gidenKutusu.liste());
  useEffect(() => gidenKutusu.dinle(setListe), []);
  return liste;
}

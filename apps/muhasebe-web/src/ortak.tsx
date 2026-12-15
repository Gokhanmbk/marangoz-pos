import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { FisDurumu, MuhasebeKullanici, MuhasebeYetkisi } from '@marangoz/shared';
import { muhasebeYetkisiVar, tl } from '@marangoz/shared';
import { api } from './api';

// Oturum ------------------------------------------------------------------

export const OturumBaglami = createContext<MuhasebeKullanici | null>(null);

export function useYetki(y: MuhasebeYetkisi): boolean {
  const k = useContext(OturumBaglami);
  return !!k && muhasebeYetkisiVar(k.rol, y);
}

// Bildirim ----------------------------------------------------------------

type Bildirim = { metin: string; tur: 'basari' | 'hata' };
export const BildirimBaglami = createContext<(metin: string, tur?: Bildirim['tur']) => void>(() => {});
export const useBildirim = () => useContext(BildirimBaglami);

export function BildirimSaglayici({ children }: { children: ReactNode }) {
  const [b, setB] = useState<Bildirim | null>(null);
  const goster = useCallback((metin: string, tur: Bildirim['tur'] = 'basari') => {
    setB({ metin, tur });
    window.setTimeout(() => setB((x) => (x?.metin === metin ? null : x)), tur === 'hata' ? 7000 : 3500);
  }, []);
  return (
    <BildirimBaglami.Provider value={goster}>
      {children}
      {b && (
        <div className={`bildirim ${b.tur}`} role="status" onClick={() => setB(null)}>
          {b.metin}
        </div>
      )}
    </BildirimBaglami.Provider>
  );
}

// Veri yükleme ------------------------------------------------------------

export function useVeri<T>(yol: string | null) {
  const [veri, setVeri] = useState<T | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [yukleniyor, setYukleniyor] = useState(false);
  const [sayac, setSayac] = useState(0);
  useEffect(() => {
    if (!yol) return;
    let iptal = false;
    setYukleniyor(true);
    api
      .get<T>(yol)
      .then((v) => !iptal && (setVeri(v), setHata(null)))
      .catch((e) => !iptal && setHata(e.message))
      .finally(() => !iptal && setYukleniyor(false));
    return () => {
      iptal = true;
    };
  }, [yol, sayac]);
  return { veri, hata, yukleniyor, yenile: () => setSayac((s) => s + 1) };
}

/** Bir işlemi çalıştırır, hatayı bildirir; çalışırken düğmeleri kilitlemek için meşgul döner */
export function useIslem() {
  const bildir = useBildirim();
  const [mesgul, setMesgul] = useState(false);
  const calistir = async <T,>(fn: () => Promise<T>, basari?: string): Promise<T | undefined> => {
    setMesgul(true);
    try {
      const r = await fn();
      if (basari) bildir(basari);
      return r;
    } catch (e: any) {
      bildir(e.message ?? 'Hata', 'hata');
      return undefined;
    } finally {
      setMesgul(false);
    }
  };
  return { mesgul, calistir };
}

// Görsel parçalar ------------------------------------------------------------

export function Tutar({ k, bos = '' }: { k: number | null | undefined; bos?: string }) {
  if (!k) return <span className="tutar soluk">{bos}</span>;
  return <span className={`tutar${k < 0 ? ' eksi' : ''}`}>{tl(k)}</span>;
}

const DURUM_ADI: Record<FisDurumu, string> = { taslak: 'Onay bekliyor', onayli: 'Onaylı', reddedildi: 'Reddedildi' };
export function DurumRozeti({ d }: { d: FisDurumu }) {
  return <span className={`rozet ${d}`}>{DURUM_ADI[d]}</span>;
}

export const KAYNAK_ADI: Record<string, string> = { elle: 'Elle', pos: 'POS', ters_kayit: 'Ters kayıt', ajan: 'Claude' };
export const HAZIRLAYAN_ADI: Record<string, string> = { kullanici: 'Kullanıcı', sistem: 'Sistem (otomatik)', claude: 'Claude ajanı' };

export function Durum({ yukleniyor, hata, children }: { yukleniyor?: boolean; hata?: string | null; children?: ReactNode }) {
  if (hata) return <div className="uyari hata">{hata}</div>;
  if (yukleniyor) return <div className="soluk bosluk">Yükleniyor…</div>;
  return <>{children}</>;
}

export function Modal({ baslik, kapat, children, genis }: { baslik: string; kapat: () => void; children: ReactNode; genis?: boolean }) {
  useEffect(() => {
    const t = (e: KeyboardEvent) => e.key === 'Escape' && kapat();
    window.addEventListener('keydown', t);
    return () => window.removeEventListener('keydown', t);
  }, [kapat]);
  return (
    <div className="modal-arka" onMouseDown={(e) => e.target === e.currentTarget && kapat()}>
      <div className={`modal${genis ? ' genis' : ''}`} role="dialog" aria-label={baslik}>
        <div className="modal-baslik">
          <h2>{baslik}</h2>
          <button className="dugme hayalet" onClick={kapat} aria-label="Kapat">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function TarihAraligi({ bas, bit, degis }: { bas: string; bit: string; degis: (bas: string, bit: string) => void }) {
  return (
    <div className="satir-araci">
      <label>
        Başlangıç
        <input type="date" value={bas} onChange={(e) => degis(e.target.value, bit)} />
      </label>
      <label>
        Bitiş
        <input type="date" value={bit} onChange={(e) => degis(bas, e.target.value)} />
      </label>
    </div>
  );
}

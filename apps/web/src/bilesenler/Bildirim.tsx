import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

type Tur = 'bilgi' | 'basari' | 'hata';
interface B {
  id: number;
  metin: string;
  tur: Tur;
}

const Baglam = createContext<(metin: string, tur?: Tur) => void>(() => {});
export const useBildir = () => useContext(Baglam);

export function BildirimSaglayici({ children }: { children: ReactNode }) {
  const [liste, setListe] = useState<B[]>([]);
  const bildir = useCallback((metin: string, tur: Tur = 'bilgi') => {
    const id = Date.now() + Math.random();
    setListe((l) => [...l.slice(-3), { id, metin, tur }]);
    setTimeout(() => setListe((l) => l.filter((x) => x.id !== id)), tur === 'hata' ? 6000 : 3000);
  }, []);
  return (
    <Baglam.Provider value={bildir}>
      {children}
      <div className="bildirimler" aria-live="polite">
        {liste.map((b) => (
          <div key={b.id} className={`bildirim ${b.tur}`} onClick={() => setListe((l) => l.filter((x) => x.id !== b.id))}>
            {b.metin}
          </div>
        ))}
      </div>
    </Baglam.Provider>
  );
}

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { IstekHatasi } from '../api';
import { useBildir } from './Bildirim';
import { Modal } from './Modal';
import { Tuslar } from './Tuslar';

type Onay = { pin: string } | undefined;
type IslemFn = <T>(fn: (onay: Onay) => Promise<T>, basariMesaji?: string) => Promise<T | undefined>;

const Baglam = createContext<IslemFn>(async () => undefined);

/**
 * Sunucu işlemlerini çalıştırır: hata olursa bildirim gösterir; işlem yönetici onayı
 * gerektiriyorsa yönetici PIN'i ister ve işlemi onayla tekrar dener.
 */
export const useIslem = () => useContext(Baglam);

export function IslemSaglayici({ children }: { children: ReactNode }) {
  const bildir = useBildir();
  const [onayIstegi, setOnayIstegi] = useState<{ mesaj: string } | null>(null);
  const [pin, setPin] = useState('');
  const cozucu = useRef<((p: string | null) => void) | null>(null);

  const pinIste = (mesaj: string) =>
    new Promise<string | null>((coz) => {
      cozucu.current = coz;
      setPin('');
      setOnayIstegi({ mesaj });
    });

  const bitir = (p: string | null) => {
    setOnayIstegi(null);
    cozucu.current?.(p);
    cozucu.current = null;
  };

  const islem: IslemFn = useCallback(
    async (fn, basariMesaji) => {
      let onay: Onay;
      for (;;) {
        try {
          const sonuc = await fn(onay);
          if (basariMesaji) bildir(basariMesaji, 'basari');
          const yh = (sonuc as any)?.yazdirma_hatalari as string[] | undefined;
          yh?.forEach((m) => bildir(m, 'hata'));
          return sonuc;
        } catch (e) {
          if (e instanceof IstekHatasi && e.onayGerekli) {
            const p = await pinIste(onay ? 'PIN hatalı, tekrar deneyin' : e.message);
            if (!p) return undefined;
            onay = { pin: p };
            continue;
          }
          bildir(e instanceof Error ? e.message : String(e), 'hata');
          return undefined;
        }
      }
    },
    [bildir],
  );

  return (
    <Baglam.Provider value={islem}>
      {children}
      {onayIstegi && (
        <Modal
          baslik="Yönetici onayı"
          kapat={() => bitir(null)}
          alt={
            <>
              <button className="dugme" onClick={() => bitir(null)}>
                Vazgeç
              </button>
              <button className="dugme ana" disabled={pin.length < 4} onClick={() => bitir(pin)}>
                Onayla
              </button>
            </>
          }
        >
          <p className="aciklama">{onayIstegi.mesaj}</p>
          <div className="pin-noktalar">{pin.replace(/./g, '●') || ' '}</div>
          <Tuslar deger={pin} degistir={setPin} azami={6} />
        </Modal>
      )}
    </Baglam.Provider>
  );
}

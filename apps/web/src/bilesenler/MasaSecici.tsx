import type { BolgeOzeti } from '@marangoz/shared';
import { useKaynak } from '../kancalar';
import { Modal } from './Modal';

/** Taşıma, aktarma ve birleştirme için hedef masa seçimi */
export function MasaSecici(p: {
  baslik: string;
  haric?: string | null;
  /** 'bos': yalnızca boş masalar, 'dolu': yalnızca dolu, 'hepsi' */
  filtre: 'bos' | 'dolu' | 'hepsi';
  sec: (masa: BolgeOzeti['masalar'][number]) => void;
  kapat: () => void;
}) {
  const { veri } = useKaynak<{ bolgeler: BolgeOzeti[] }>('/salon', (o) => o.tip === 'salon');
  return (
    <Modal baslik={p.baslik} kapat={p.kapat} genis>
      {!veri && <p>Yükleniyor…</p>}
      {veri?.bolgeler.map((b) => {
        const masalar = b.masalar.filter(
          (m) => m.id !== p.haric && (p.filtre === 'hepsi' || (p.filtre === 'bos' ? m.durum === 'bos' : m.durum !== 'bos')),
        );
        if (masalar.length === 0) return null;
        return (
          <section key={b.id} className="secici-bolge">
            <h3>{b.ad}</h3>
            <div className="secici-izgara">
              {masalar.map((m) => (
                <button key={m.id} className={`masa-kucuk ${m.durum}`} onClick={() => p.sec(m)}>
                  {m.ad}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </Modal>
  );
}

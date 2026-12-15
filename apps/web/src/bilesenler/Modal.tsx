import type { ReactNode } from 'react';

export function Modal(p: { baslik: string; kapat: () => void; children: ReactNode; genis?: boolean; alt?: ReactNode }) {
  return (
    <div className="modal-arka" onPointerDown={(e) => e.target === e.currentTarget && p.kapat()}>
      <div className={`modal ${p.genis ? 'modal-genis' : ''}`} role="dialog" aria-label={p.baslik}>
        <header className="modal-baslik">
          <h2>{p.baslik}</h2>
          <button className="dugme hayalet" onClick={p.kapat} aria-label="Kapat">
            ✕
          </button>
        </header>
        <div className="modal-icerik">{p.children}</div>
        {p.alt && <footer className="modal-alt">{p.alt}</footer>}
      </div>
    </div>
  );
}

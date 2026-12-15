import { useCallback, useEffect, useRef, useState } from 'react';
import type { YayinOlayi } from '@marangoz/shared';
import { api, canli, IstekHatasi } from './api';

/**
 * Bir API kaynağını yükler ve ilgili canlı olay gelince yeniden yükler.
 * `ilgili` verilmezse yalnızca ilk yüklemede çalışır.
 */
export function useKaynak<T>(yol: string | null, ilgili?: (o: YayinOlayi) => boolean) {
  const [veri, setVeri] = useState<T | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const ilgiliRef = useRef(ilgili);
  ilgiliRef.current = ilgili;

  const yukle = useCallback(async () => {
    if (!yol) return;
    try {
      setVeri(await api.get<T>(yol));
      setHata(null);
    } catch (e) {
      setHata(e instanceof IstekHatasi ? e.message : String(e));
    }
  }, [yol]);

  useEffect(() => {
    setVeri(null);
    void yukle();
    return canli.dinle((o) => {
      if (ilgiliRef.current && (o.tip === 'yenile' || ilgiliRef.current(o))) void yukle();
    });
  }, [yukle]);

  return { veri, hata, yukle, setVeri };
}

export function useCanliBaglanti() {
  const [bagli, setBagli] = useState(canli.bagli);
  useEffect(() => canli.baglantiyiDinle(setBagli), []);
  return bagli;
}

/** Her dakika yeniden çizim (geçen süre göstergeleri için) */
export function useDakika() {
  const [, setT] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setT((t) => t + 1), 30_000);
    return () => clearInterval(i);
  }, []);
}

export function gecenSure(iso: string): string {
  const dk = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (dk < 60) return `${dk} dk`;
  return `${Math.floor(dk / 60)} sa ${dk % 60} dk`;
}

export function saat(iso: string): string {
  return new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

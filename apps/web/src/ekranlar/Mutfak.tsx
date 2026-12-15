import { useEffect, useState } from 'react';
import type { MutfakDurumu, MutfakFisi } from '@marangoz/shared';
import { api } from '../api';
import { useIslem } from '../bilesenler/Islem';
import { gecenSure, saat, useDakika, useKaynak } from '../kancalar';

interface Istasyon {
  id: string;
  ad: string;
}

const SONRAKI: Record<MutfakDurumu, MutfakDurumu> = {
  bekliyor: 'hazirlaniyor',
  hazirlaniyor: 'hazir',
  hazir: 'hazirlaniyor',
  servis: 'servis',
};

/** İstasyon ekranı: bu cihazın hangi istasyonu gösterdiği tarayıcıda hatırlanır. */
export function Mutfak() {
  const islem = useIslem();
  useDakika();
  const { veri: istasyonlar } = useKaynak<Istasyon[]>('/istasyonlar');
  const [istasyonId, setIstasyonId] = useState<string | null>(() => localStorage.getItem('marangoz.istasyon'));
  const { veri: fisler } = useKaynak<MutfakFisi[]>(istasyonId ? `/mutfak/${istasyonId}` : null, (o) => o.tip === 'mutfak');

  useEffect(() => {
    if (istasyonlar && !istasyonlar.some((i) => i.id === istasyonId)) setIstasyonId(istasyonlar[0]?.id ?? null);
  }, [istasyonlar, istasyonId]);
  useEffect(() => {
    if (istasyonId) localStorage.setItem('marangoz.istasyon', istasyonId);
  }, [istasyonId]);

  const durum = (satir_idleri: string[], d: MutfakDurumu) => islem(() => api.post('/mutfak/durum', { satir_idleri, durum: d }));

  return (
    <div className="mutfak">
      <div className="bolge-sekmeleri">
        {istasyonlar?.map((i) => (
          <button key={i.id} className={`sekme-hap ${i.id === istasyonId ? 'aktif' : ''}`} onClick={() => setIstasyonId(i.id)}>
            {i.ad}
          </button>
        ))}
        <span className="kucuk-metin">Ürüne dokununca: Hazırlanıyor → Hazır</span>
      </div>
      <div className="fis-izgara">
        {fisler?.length === 0 && <p className="bos-mesaj">Bekleyen sipariş yok.</p>}
        {fisler?.map((f) => {
          const ilk = f.satirlar[0].gonderim_zamani;
          const dk = (Date.now() - new Date(ilk).getTime()) / 60000;
          const hepsiHazir = f.satirlar.every((s) => s.mutfak_durumu === 'hazir');
          return (
            <article key={f.adisyon_id + ilk} className={`fis ${dk > 20 ? 'gec' : dk > 10 ? 'uyari' : ''} ${hepsiHazir ? 'hazir' : ''}`}>
              <header>
                <strong>{f.masa_adi ? `Masa ${f.masa_adi}` : f.tur === 'paket' ? `Paket #${f.adisyon_no}` : `Gel-al #${f.adisyon_no}`}</strong>
                <span>
                  {saat(ilk)} · {gecenSure(ilk)}
                </span>
              </header>
              <div className="kucuk-metin">{f.garson_adi}</div>
              <ul>
                {f.satirlar.map((s) => (
                  <li key={s.id} className={s.mutfak_durumu} onClick={() => durum([s.id], SONRAKI[s.mutfak_durumu])}>
                    <span className="fis-miktar">{s.miktar}</span>
                    <div>
                      <div>{s.urun_adi}</div>
                      {s.secenekler.length > 0 && <div className="satir-secenek">{s.secenekler.join(', ')}</div>}
                      {s.not && <div className="satir-not">Not: {s.not}</div>}
                    </div>
                    <span className="fis-durum">{s.mutfak_durumu === 'hazirlaniyor' ? 'Hazırlanıyor' : s.mutfak_durumu === 'hazir' ? 'Hazır' : ''}</span>
                  </li>
                ))}
              </ul>
              <footer>
                {hepsiHazir ? (
                  <button className="dugme ana genis" onClick={() => durum(f.satirlar.map((s) => s.id), 'servis')}>
                    Servis edildi
                  </button>
                ) : (
                  <button className="dugme genis" onClick={() => durum(f.satirlar.map((s) => s.id), 'hazir')}>
                    Tümü hazır
                  </button>
                )}
              </footer>
            </article>
          );
        })}
      </div>
    </div>
  );
}

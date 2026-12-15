import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tl, type BolgeOzeti, type MasaOzeti } from '@marangoz/shared';
import { api } from '../api';
import { useIslem } from '../bilesenler/Islem';
import { gecenSure, useDakika, useKaynak } from '../kancalar';
import { useOturum } from '../Uygulama';

interface Paket {
  id: string;
  no: number;
  tur: 'paket' | 'gel_al';
  musteri_adi: string | null;
  acilis_zamani: string;
  garson_adi: string;
  toplam: number;
}

export function Salon() {
  const { git } = useOturum();
  const islem = useIslem();
  useDakika();
  const { veri } = useKaynak<{ bolgeler: BolgeOzeti[]; paketler: Paket[] }>('/salon', (o) => o.tip === 'salon');
  const [bolgeId, setBolgeId] = useState<string | null>(() => localStorage.getItem('marangoz.bolge'));

  useEffect(() => {
    if (veri && !veri.bolgeler.some((b) => b.id === bolgeId)) setBolgeId(veri.bolgeler[0]?.id ?? null);
  }, [veri, bolgeId]);
  useEffect(() => {
    if (bolgeId) localStorage.setItem('marangoz.bolge', bolgeId);
  }, [bolgeId]);

  const masayaDokun = async (m: MasaOzeti) => {
    if (m.adisyon) return git({ ad: 'adisyon', id: m.adisyon.id });
    const r = await islem(() => api.post<{ adisyon_id: string }>('/adisyonlar', { tur: 'masa', masa_id: m.id }));
    if (r) git({ ad: 'adisyon', id: r.adisyon_id });
  };

  const masasizAc = async (tur: 'paket' | 'gel_al') => {
    const r = await islem(() => api.post<{ adisyon_id: string }>('/adisyonlar', { tur }));
    if (r) git({ ad: 'adisyon', id: r.adisyon_id });
  };

  if (!veri) return <div className="ortala">Yükleniyor…</div>;
  const bolge = veri.bolgeler.find((b) => b.id === bolgeId) ?? veri.bolgeler[0];
  const tum = veri.bolgeler.flatMap((b) => b.masalar);
  const dolu = tum.filter((m) => m.durum !== 'bos').length;
  const acikToplam = tum.reduce((t, m) => t + (m.adisyon?.kalan ?? 0), 0);

  return (
    <div className="salon">
      <div className="salon-ust">
        <div className="bolge-sekmeleri">
          {veri.bolgeler.map((b) => {
            const d = b.masalar.filter((m) => m.durum !== 'bos').length;
            return (
              <button key={b.id} className={`sekme-hap ${b.id === bolge?.id ? 'aktif' : ''}`} onClick={() => setBolgeId(b.id)}>
                {b.ad} <span className="rozet">{d}/{b.masalar.length}</span>
              </button>
            );
          })}
        </div>
        <div className="salon-ozet">
          <span>
            {dolu} dolu masa · açık hesap <strong>{tl(acikToplam)}</strong>
          </span>
          <button className="dugme" onClick={() => masasizAc('gel_al')}>
            + Gel-al
          </button>
          <button className="dugme" onClick={() => masasizAc('paket')}>
            + Paket
          </button>
        </div>
      </div>

      {veri.paketler.length > 0 && (
        <div className="paket-seridi">
          {veri.paketler.map((p) => (
            <button key={p.id} className="paket-kart" onClick={() => git({ ad: 'adisyon', id: p.id })}>
              <strong>{p.tur === 'paket' ? 'Paket' : 'Gel-al'} #{p.no}</strong>
              <span>{p.musteri_adi ?? p.garson_adi}</span>
              <span>{tl(p.toplam)}</span>
            </button>
          ))}
        </div>
      )}

      {bolge && <MasaPlani bolge={bolge} dokun={masayaDokun} />}

      <div className="lejant">
        <span className="lj bos">Boş</span>
        <span className="lj dolu">Dolu</span>
        <span className="lj hesap_istendi">Hesap istendi</span>
        <span className="lj gonderilmemis">Gönderilmemiş sipariş</span>
      </div>
    </div>
  );
}

/** Masaları kayıtlı konumlarında gösterir; plan ekrana sığacak şekilde ölçeklenir. */
export function MasaPlani({ bolge, dokun }: { bolge: BolgeOzeti; dokun: (m: MasaOzeti) => void }) {
  const kap = useRef<HTMLDivElement>(null);
  const [olcek, setOlcek] = useState(1);
  const genislik = Math.max(400, ...bolge.masalar.map((m) => m.x + m.genislik + 30));
  const yukseklik = Math.max(300, ...bolge.masalar.map((m) => m.y + m.yukseklik + 30));

  useLayoutEffect(() => {
    const el = kap.current;
    if (!el) return;
    const hesapla = () => setOlcek(Math.min(1.6, el.clientWidth / genislik));
    hesapla();
    const ro = new ResizeObserver(hesapla);
    ro.observe(el);
    return () => ro.disconnect();
  }, [genislik]);

  return (
    <div className="plan-kap" ref={kap}>
      <div className="plan" style={{ width: genislik * olcek, height: yukseklik * olcek }}>
        {bolge.masalar.map((m) => (
          <button
            key={m.id}
            className={`masa ${m.durum} ${m.sekil} ${m.adisyon?.gonderilmemis_var ? 'gonderilmemis' : ''}`}
            style={{ left: m.x * olcek, top: m.y * olcek, width: m.genislik * olcek, height: m.yukseklik * olcek }}
            onClick={() => dokun(m)}
          >
            <span className="masa-ad">{m.ad}</span>
            {m.adisyon ? (
              <>
                <span className="masa-tutar">{tl(m.adisyon.kalan)}</span>
                <span className="masa-alt">
                  {gecenSure(m.adisyon.acilis_zamani)} · {m.adisyon.garson_adi}
                </span>
              </>
            ) : (
              <span className="masa-alt">{m.kapasite} kişilik</span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

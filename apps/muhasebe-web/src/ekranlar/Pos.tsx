import { useState } from 'react';
import type { PosAktarimSonucu, PosVardiyasi } from '@marangoz/shared';
import { api, trZaman } from '../api';
import { Durum, DurumRozeti, Tutar, useBildirim, useIslem, useVeri, useYetki } from '../ortak';
import { FisDetay } from './Fisler';

const ALT_ADI: Record<string, string> = { satis: 'Satış', kasa: 'Kasa hareketleri', sayim: 'Sayım farkı' };

export function Pos() {
  const { veri, hata, yukleniyor, yenile } = useVeri<PosVardiyasi[]>('/pos/vardiyalar');
  const yazabilir = useYetki('defter.yaz');
  const { mesgul, calistir } = useIslem();
  const bildir = useBildirim();
  const [acik, setAcik] = useState<string | null>(null);

  const ozetle = (s: PosAktarimSonucu) => {
    const taslak = s.fisler.filter((f) => f.durum === 'taslak').length;
    return taslak ? `${s.fisler.length} fiş oluştu, ${taslak} tanesi onayınızı bekliyor` : `${s.fisler.length} fiş oluştu ve deftere geçti`;
  };

  const tumu = async () => {
    const r = await calistir(() => api.post<{ aktarilan: PosAktarimSonucu[]; atlanan: number }>('/pos/aktar'));
    if (!r) return;
    const fis = r.aktarilan.reduce((a, x) => a + x.fisler.length, 0);
    const taslak = r.aktarilan.reduce((a, x) => a + x.fisler.filter((f) => f.durum === 'taslak').length, 0);
    bildir(
      r.aktarilan.length
        ? `${r.aktarilan.length} gün sonu aktarıldı: ${fis} fiş, ${taslak} tanesi onay bekliyor${r.atlanan ? `. ${r.atlanan} boş vardiya atlandı` : ''}`
        : 'Aktarılacak gün sonu yok',
    );
    yenile();
  };

  const bekleyen = veri?.filter((v) => !v.aktarildi && (v.ciro || v.tahsilat || v.kasa_farki)).length ?? 0;

  return (
    <>
      <header className="baslik">
        <h1>POS aktarımı</h1>
        {yazabilir && (
          <button className="dugme ana" disabled={mesgul || !bekleyen} onClick={tumu}>
            Aktarılmamışların tümünü aktar ({bekleyen})
          </button>
        )}
      </header>
      <p className="soluk">
        Kasada gün sonu yapılan her vardiya buraya gelir. Aktarınca satışlar ödeme türüne ve KDV oranına göre deftere işlenir. Tahsilat satışla
        kuruşu kuruşuna tutuyorsa satış fişi kendiliğinden onaylanır; kasa masrafları ve sayım farkları her zaman onayınızı bekler.
      </p>
      <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
        {veri && veri.length === 0 && <div className="bos-durum">POS'ta henüz kapanmış vardiya yok.</div>}
        {veri && veri.length > 0 && (
          <table className="tablo">
            <thead>
              <tr>
                <th>Vardiya</th>
                <th className="sag">Satış</th>
                <th className="sag">Tahsilat</th>
                <th className="sag">Kasa farkı</th>
                <th>Muhasebe</th>
                <th className="dar" />
              </tr>
            </thead>
            <tbody>
              {veri.map((v) => (
                <tr key={v.vardiya_id}>
                  <td>
                    {trZaman(v.acilis_zamani)} – {trZaman(v.kapanis_zamani)}
                    <div className="soluk kucuk-yazi">Açan: {v.acan_adi}</div>
                  </td>
                  <td className="sag">
                    <Tutar k={v.ciro} bos="0,00 ₺" />
                  </td>
                  <td className="sag">
                    <Tutar k={v.tahsilat} bos="0,00 ₺" />
                    {v.ciro !== v.tahsilat && <div className="isaret dikkat">Tutmuyor</div>}
                  </td>
                  <td className="sag">
                    <Tutar k={v.kasa_farki} bos="—" />
                  </td>
                  <td>
                    {v.fisler.length === 0 && <span className="soluk">Aktarılmadı</span>}
                    {v.fisler.map((f) => (
                      <button key={f.id} className="fis-cipi" onClick={() => setAcik(f.id)}>
                        {ALT_ADI[f.kaynak_alt] ?? f.kaynak_alt} <DurumRozeti d={f.durum} />
                      </button>
                    ))}
                  </td>
                  <td>
                    {!v.aktarildi && yazabilir && (
                      <button
                        className="dugme kucuk"
                        disabled={mesgul}
                        onClick={async () => {
                          const r = await calistir(() => api.post<PosAktarimSonucu>(`/pos/vardiyalar/${v.vardiya_id}/aktar`));
                          if (r) {
                            bildir(ozetle(r));
                            yenile();
                          }
                        }}
                      >
                        Aktar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Durum>
      {acik && <FisDetay id={acik} kapat={() => setAcik(null)} degisti={yenile} ac={setAcik} />}
    </>
  );
}

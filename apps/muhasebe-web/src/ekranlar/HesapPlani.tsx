import { useState } from 'react';
import type { Hesap } from '@marangoz/shared';
import { api } from '../api';
import { Durum, Modal, useIslem, useVeri, useYetki } from '../ortak';

const TUR_ADI = { aktif: 'Aktif (varlık)', pasif: 'Pasif (kaynak)', gelir: 'Gelir', gider: 'Gider' };

export function HesapPlani() {
  const { veri, hata, yukleniyor, yenile } = useVeri<Hesap[]>('/hesaplar');
  const [arama, setArama] = useState('');
  const [yeni, setYeni] = useState<Hesap | null>(null);
  const yazabilir = useYetki('defter.yaz');
  const a = arama.trim().toLocaleLowerCase('tr');
  const liste = (veri ?? []).filter((h) => !a || h.kod.startsWith(a) || h.ad.toLocaleLowerCase('tr').includes(a));

  return (
    <>
      <header className="baslik">
        <h1>Hesap planı</h1>
      </header>
      <p className="soluk">
        Tekdüzen Hesap Planı. Kayıtlar yalnızca alt hesaplara yapılır (ör. 770 yerine 770.01 Kira). Yeni bir gider türü için ana hesabın yanındaki
        “Alt hesap” düğmesini kullanın.
      </p>
      <div className="suzgec">
        <input placeholder="Kod veya ad ara" value={arama} onChange={(e) => setArama(e.target.value)} />
      </div>
      <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
        <table className="tablo">
          <thead>
            <tr>
              <th className="dar">Kod</th>
              <th>Ad</th>
              <th className="dar">Tür</th>
              <th className="dar" />
            </tr>
          </thead>
          <tbody>
            {liste.map((h) => (
              <tr key={h.kod} className={`${h.ust_kod ? 'alt-hesap' : 'ana-hesap'}${h.aktif ? '' : ' pasif'}`}>
                <td>
                  <a href={`#/raporlar?sekme=ekstre&kod=${h.kod}`}>{h.kod}</a>
                </td>
                <td>{h.ad}</td>
                <td className="soluk">{TUR_ADI[h.tur]}</td>
                <td>
                  {yazabilir && (
                    <button className="dugme kucuk hayalet" onClick={() => setYeni(h)}>
                      + Alt hesap
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Durum>
      {yeni && <AltHesapFormu ust={yeni} kapat={() => setYeni(null)} eklendi={() => (setYeni(null), yenile())} />}
    </>
  );
}

function AltHesapFormu({ ust, kapat, eklendi }: { ust: Hesap; kapat: () => void; eklendi: () => void }) {
  const [ad, setAd] = useState('');
  const { mesgul, calistir } = useIslem();
  return (
    <Modal baslik={`${ust.kod} ${ust.ad} altına hesap`} kapat={kapat}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await calistir(() => api.post<Hesap>('/hesaplar', { ust_kod: ust.kod, ad }));
          if (r) eklendi();
        }}
      >
        <label>
          Hesap adı
          <input value={ad} onChange={(e) => setAd(e.target.value)} autoFocus required placeholder="Ör. Kahve çekirdeği alımları" />
        </label>
        <p className="soluk kucuk-yazi">Kod sıradaki numarayla otomatik verilir.</p>
        <div className="eylemler">
          <button type="button" className="dugme" onClick={kapat}>
            Vazgeç
          </button>
          <button className="dugme ana" disabled={mesgul}>
            Ekle
          </button>
        </div>
      </form>
    </Modal>
  );
}

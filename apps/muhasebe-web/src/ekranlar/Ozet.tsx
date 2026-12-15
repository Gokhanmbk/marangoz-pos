import type { MuhasebeOzeti } from '@marangoz/shared';
import { Durum, Tutar, useVeri } from '../ortak';

export function Ozet() {
  const { veri, hata, yukleniyor } = useVeri<MuhasebeOzeti>('/ozet');
  const ay = new Date().toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
  return (
    <>
      <header className="baslik">
        <h1>Özet</h1>
      </header>
      <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
        {veri && (
          <>
            <div className="kartlar">
              <a className={`kart${veri.onay_bekleyen ? ' dikkat' : ''}`} href="#/onay">
                <span>Onay bekleyen fiş</span>
                <strong>{veri.onay_bekleyen}</strong>
              </a>
              <a className={`kart${veri.aktarilmamis_vardiya ? ' dikkat' : ''}`} href="#/pos">
                <span>Aktarılmamış POS gün sonu</span>
                <strong>{veri.aktarilmamis_vardiya ?? '—'}</strong>
                {veri.aktarilmamis_vardiya === null && <small>POS'a ulaşılamıyor</small>}
              </a>
              <div className="kart">
                <span>Kasa bakiyesi (100)</span>
                <strong>
                  <Tutar k={veri.bu_ay.kasa} bos="0,00 ₺" />
                </strong>
              </div>
              <div className="kart">
                <span>Banka ve kart alacakları (102, 108)</span>
                <strong>
                  <Tutar k={veri.bu_ay.banka} bos="0,00 ₺" />
                </strong>
              </div>
            </div>
            <h2 className="ara-baslik">{ay}</h2>
            <div className="kartlar">
              <div className="kart">
                <span>Gelir</span>
                <strong>
                  <Tutar k={veri.bu_ay.gelir} bos="0,00 ₺" />
                </strong>
              </div>
              <div className="kart">
                <span>Gider</span>
                <strong>
                  <Tutar k={veri.bu_ay.gider} bos="0,00 ₺" />
                </strong>
              </div>
              <div className="kart">
                <span>Fark</span>
                <strong>
                  <Tutar k={veri.bu_ay.gelir - veri.bu_ay.gider} bos="0,00 ₺" />
                </strong>
              </div>
            </div>
            <p className="soluk kucuk-yazi">
              Rakamlar yalnızca onaylanmış fişlerden hesaplanır. Ay sonu stok ve amortisman kayıtları girilmeden kâr kesinleşmez.
            </p>
          </>
        )}
      </Durum>
    </>
  );
}

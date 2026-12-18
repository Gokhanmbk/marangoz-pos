import { useEffect, useMemo, useState } from 'react';
import { ODEME_YONTEMI_ADLARI, kurusaCevir, tl, type AdisyonDetayi, type OdemeYontemi, type OkcCihazi } from '@marangoz/shared';
import { api } from '../api';
import { useBildir } from '../bilesenler/Bildirim';
import { useIslem } from '../bilesenler/Islem';
import { Modal } from '../bilesenler/Modal';
import { Tuslar } from '../bilesenler/Tuslar';
import { useOturum } from '../Uygulama';

type Cevap = { adisyon: AdisyonDetayi; para_ustu: number; kapandi: boolean };

/** Yasal olarak yazar kasa POS'tan fişlenmesi gereken yöntemler */
const OKC_YONTEMLERI: OdemeYontemi[] = ['nakit', 'kart', 'yemek_karti'];
const SON_OKC = 'marangoz_son_okc';

const kurusMetni = (k: number) => (k / 100).toFixed(2).replace('.', ',').replace(/,00$/, '');

export function OdemePaneli(p: { adisyon: AdisyonDetayi; kapat: () => void; guncellendi: (a: AdisyonDetayi) => void }) {
  const a = p.adisyon;
  const islem = useIslem();
  const bildir = useBildir();
  const { yetkili } = useOturum();

  // Ürün bazında ödeme için seçim: satır id -> miktar
  const [secim, setSecim] = useState<Record<string, number>>({});
  const [tutarMetni, setTutarMetni] = useState('');
  const [alinanMetni, setAlinanMetni] = useState('');
  const [odak, setOdak] = useState<'tutar' | 'alinan'>('tutar');
  const [sonParaUstu, setSonParaUstu] = useState<number | null>(null);
  const [okcler, setOkcler] = useState<OkcCihazi[]>([]);
  const [okcId, setOkcId] = useState<string | null>(null);

  useEffect(() => {
    api.get<OkcCihazi[]>('/okc-cihazlari').then((l) => {
      setOkcler(l);
      // Bu tablette en son kullanılan cihaz seçili gelsin
      const son = localStorage.getItem(SON_OKC);
      setOkcId(l.find((c) => c.id === son)?.id ?? l[0]?.id ?? null);
    }).catch(() => undefined);
  }, []);
  const okcAdi = okcler.find((c) => c.id === okcId)?.ad;

  const odenebilir = a.satirlar.filter((s) => !s.iptal && !s.odendi && s.tutar > 0);
  const seciliToplam = useMemo(
    () =>
      odenebilir.reduce((t, s) => {
        const m = secim[s.id] ?? 0;
        return t + Math.round((s.tutar * m) / s.miktar);
      }, 0),
    [secim, odenebilir],
  );
  const urunBazinda = Object.values(secim).some((m) => m > 0);
  const onerilen = urunBazinda ? Math.min(seciliToplam, a.kalan) : a.kalan;
  const tutar = tutarMetni ? kurusaCevir(tutarMetni) : onerilen;
  const alinan = alinanMetni ? kurusaCevir(alinanMetni) : null;
  const paraUstu = alinan != null && tutar != null ? alinan - tutar : 0;
  const gecerli = tutar != null && tutar > 0 && tutar <= a.kalan;

  useEffect(() => {
    setTutarMetni('');
  }, [secim]);

  const ode = async (yontem: OdemeYontemi) => {
    if (!gecerli) return;
    if (alinan != null && (yontem !== 'nakit' || alinan < tutar!)) {
      bildir(yontem !== 'nakit' ? 'Alınan tutar yalnızca nakitte girilir' : 'Alınan tutar ödemeden az olamaz', 'hata');
      return;
    }
    const okcGerekli = okcler.length > 0 && OKC_YONTEMLERI.includes(yontem);
    if (okcGerekli && !okcId) {
      bildir('Yazar kasa POS seçin', 'hata');
      return;
    }
    if (okcId) localStorage.setItem(SON_OKC, okcId);
    const satirlar = urunBazinda
      ? Object.entries(secim)
          .filter(([, m]) => m > 0)
          .map(([satir_id, miktar]) => ({ satir_id, miktar }))
      : undefined;
    const r = await islem<Cevap>(() =>
      api.post(`/adisyonlar/${a.id}/odemeler`, {
        yontem,
        tutar: tutarMetni || !urunBazinda ? tutar : undefined,
        satirlar,
        alinan: alinan ?? undefined,
        okc_cihaz_id: okcGerekli ? okcId : undefined,
      }),
    );
    if (!r) return;
    setSecim({});
    setTutarMetni('');
    setAlinanMetni('');
    if (r.para_ustu > 0) setSonParaUstu(r.para_ustu);
    if (r.kapandi) {
      bildir(r.para_ustu > 0 ? `Hesap kapandı · Para üstü ${tl(r.para_ustu)}` : 'Hesap kapandı', 'basari');
      if (r.para_ustu > 0) {
        // Para üstü ekranda kalsın, kasiyer gördükten sonra kapatsın
        setTimeout(() => p.guncellendi(r.adisyon), 2500);
        return;
      }
    } else {
      bildir(`${tl(tutar!)} alındı · kalan ${tl(r.adisyon.kalan)}`, 'basari');
    }
    p.guncellendi(r.adisyon);
  };

  const odemeIptal = async (odemeId: string) => {
    const sebep = prompt('Ödeme iptal sebebi?');
    if (!sebep?.trim()) return;
    const r = await islem<Cevap>((onay) => api.post(`/adisyonlar/${a.id}/odemeler/${odemeId}/iptal`, { sebep, onay }), 'Ödeme iptal edildi');
    if (r) p.guncellendi(r.adisyon);
  };

  const kisiyeBol = (n: number) => {
    setSecim({});
    setTimeout(() => setTutarMetni(kurusMetni(Math.ceil(a.kalan / n))));
  };

  const yontemler: OdemeYontemi[] = ['nakit', 'kart', 'yemek_karti', 'havale', 'cari'];

  return (
    <Modal baslik={`Ödeme · ${a.masa_adi ? `Masa ${a.masa_adi}` : `#${a.no}`}`} kapat={p.kapat} genis>
      <div className="odeme">
        <div className="odeme-sol">
          <h3>Ürüne göre böl</h3>
          <p className="kucuk-metin">Ödeyen kişinin ürünlerini seçin; seçim yapılmazsa tutar üzerinden ödenir.</p>
          <div className="odeme-satirlari">
            {odenebilir.map((s) => {
              const m = secim[s.id] ?? 0;
              return (
                <div key={s.id} className={`odeme-satiri ${m > 0 ? 'secili' : ''}`}>
                  <button className="odeme-satiri-ad" onClick={() => setSecim((x) => ({ ...x, [s.id]: m > 0 ? 0 : s.miktar }))}>
                    <span>
                      {s.miktar}× {s.urun_adi}
                    </span>
                    <span>{tl(s.tutar)}</span>
                  </button>
                  {s.miktar > 1 && m > 0 && (
                    <div className="adet-kontrol">
                      <button onClick={() => setSecim((x) => ({ ...x, [s.id]: Math.max(0, m - 1) }))}>−</button>
                      <span>{m}</span>
                      <button onClick={() => setSecim((x) => ({ ...x, [s.id]: Math.min(s.miktar, m + 1) }))}>+</button>
                    </div>
                  )}
                </div>
              );
            })}
            {odenebilir.length === 0 && <p className="bos-mesaj">Ürün bazında ödenecek ürün kalmadı.</p>}
          </div>
          {a.odemeler.length > 0 && (
            <>
              <h3>Alınan ödemeler</h3>
              <ul className="odeme-listesi">
                {a.odemeler.map((o) => (
                  <li key={o.id} className={o.iptal ? 'iptal' : ''}>
                    <span>
                      {ODEME_YONTEMI_ADLARI[o.yontem]} · {o.personel_adi}
                      {o.okc_fis_no && (
                        <small className="kucuk-metin"> · {o.okc_cihaz_adi} fiş {o.okc_fis_no}</small>
                      )}
                    </span>
                    <span>{tl(o.tutar)}</span>
                    {!o.iptal && (yetkili('odeme.iptal') || yetkili('odeme.al')) && (
                      <button className="dugme kucuk hayalet" onClick={() => odemeIptal(o.id)}>
                        İptal
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <div className="odeme-sag">
          <div className="odeme-ozet">
            <div>
              <span>Toplam</span>
              <strong>{tl(a.toplam)}</strong>
            </div>
            {a.odenen > 0 && (
              <div>
                <span>Ödenen</span>
                <strong>{tl(a.odenen)}</strong>
              </div>
            )}
            <div className="kalan">
              <span>Kalan</span>
              <strong>{tl(a.kalan)}</strong>
            </div>
          </div>

          <div className="secenek-dugmeler">
            <span className="kucuk-metin">Kişiye böl:</span>
            {[2, 3, 4, 5].map((n) => (
              <button key={n} className="secenek" onClick={() => kisiyeBol(n)}>
                {n} kişi
              </button>
            ))}
          </div>

          <div className="tutar-alanlari">
            <button className={`tutar-alani ${odak === 'tutar' ? 'odak' : ''}`} onClick={() => setOdak('tutar')}>
              <span>Ödenecek</span>
              <strong>{tutarMetni ? `${tutarMetni} ₺` : tl(onerilen)}</strong>
            </button>
            <button className={`tutar-alani ${odak === 'alinan' ? 'odak' : ''}`} onClick={() => setOdak('alinan')}>
              <span>Alınan nakit</span>
              <strong>{alinanMetni ? `${alinanMetni} ₺` : '—'}</strong>
            </button>
          </div>
          {odak === 'alinan' && tutar != null && (
            <div className="secenek-dugmeler">
              {[tutar, 10000, 20000, 50000, 100000, 200000]
                .filter((x, i, d) => x >= tutar && d.indexOf(x) === i)
                .slice(0, 5)
                .map((x) => (
                  <button key={x} className="secenek" onClick={() => setAlinanMetni(kurusMetni(x))}>
                    {x === tutar ? 'Tam' : tl(x)}
                  </button>
                ))}
            </div>
          )}
          {alinan != null && tutar != null && (
            <div className={`para-ustu ${paraUstu < 0 ? 'eksik' : ''}`}>
              {paraUstu < 0 ? `Eksik: ${tl(-paraUstu)}` : `Para üstü: ${tl(paraUstu)}`}
            </div>
          )}
          {sonParaUstu != null && <div className="para-ustu buyuk">Para üstü: {tl(sonParaUstu)}</div>}

          <Tuslar
            virgul
            deger={odak === 'tutar' ? tutarMetni : alinanMetni}
            degistir={odak === 'tutar' ? setTutarMetni : setAlinanMetni}
          />
          {!gecerli && tutar != null && tutar > a.kalan && <p className="hata-metni">Tutar kalan hesaptan büyük olamaz</p>}

          {okcler.length > 0 && (
            <div className="secenek-dugmeler">
              <span className="kucuk-metin">Yazar kasa:</span>
              {okcler.map((c) => (
                <button key={c.id} className={`secenek ${okcId === c.id ? 'secili' : ''}`} onClick={() => setOkcId(c.id)}>
                  {c.ad}
                </button>
              ))}
            </div>
          )}

          <div className="yontemler">
            {yontemler.map((y) => (
              <button key={y} className={`dugme yontem ${y}`} disabled={!gecerli} onClick={() => ode(y)}>
                {ODEME_YONTEMI_ADLARI[y]}
              </button>
            ))}
          </div>
          <p className="kucuk-metin">
            {okcler.length === 0
              ? 'Yazar kasa POS tanımlı değil: kart ödemesi cihazda ayrıca çekilir. Cihazlar Yönetim > Yazar kasa ekranından eklenir.'
              : `Nakit, kart ve yemek kartı ödemesi ${okcAdi ?? 'seçilen cihaz'} üzerinden fişlenir.`}
          </p>
        </div>
      </div>
    </Modal>
  );
}

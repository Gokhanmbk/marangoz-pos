import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { Cari, Fis, Hesap } from '@marangoz/shared';
import { kurusaCevir as ortakCevir, tl } from '@marangoz/shared';
import { api, bugun } from '../api';
import { Durum, useIslem, useVeri } from '../ortak';
import { git } from '../Uygulama';

interface SatirTaslagi {
  hesap: string; // "770.01 Kira Giderleri" ya da yalnız kod
  cari_id: string;
  aciklama: string;
  borc: string;
  alacak: string;
}

const bosSatir = (): SatirTaslagi => ({ hesap: '', cari_id: '', aciklama: '', borc: '', alacak: '' });
const kodAyikla = (h: string) => h.trim().split(/\s+/)[0] ?? '';
/** "20.000" gibi binlik noktalı yazımı da kabul eder (ortak çevirici bunu 20 TL okurdu) */
function kurusaCevir(m: string): number | null {
  const t = m.trim().replace(/\s|₺/g, '');
  return ortakCevir(!t.includes(',') && /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
}
const tutarMetni = (k: number) => (k ? (k / 100).toFixed(2).replace('.', ',') : '');

export function FisFormu({ id }: { id?: string }) {
  const hesaplar = useVeri<Hesap[]>('/hesaplar');
  const cariler = useVeri<Cari[]>('/cariler');
  const mevcut = useVeri<Fis>(id ? `/fisler/${id}` : null);
  const { mesgul, calistir } = useIslem();

  const [tarih, setTarih] = useState(bugun());
  const [aciklama, setAciklama] = useState('');
  const [belgeTuru, setBelgeTuru] = useState('');
  const [belgeNo, setBelgeNo] = useState('');
  const [belgeTarihi, setBelgeTarihi] = useState('');
  const [satirlar, setSatirlar] = useState<SatirTaslagi[]>([bosSatir(), bosSatir()]);

  useEffect(() => {
    const f = mevcut.veri;
    if (!f) return;
    setTarih(f.tarih);
    setAciklama(f.aciklama);
    setBelgeTuru(f.belge_turu ?? '');
    setBelgeNo(f.belge_no ?? '');
    setBelgeTarihi(f.belge_tarihi ?? '');
    setSatirlar(
      f.satirlar!.map((s) => ({
        hesap: `${s.hesap_kodu} ${s.hesap_adi ?? ''}`.trim(),
        cari_id: s.cari_id ?? '',
        aciklama: s.aciklama ?? '',
        borc: tutarMetni(s.borc),
        alacak: tutarMetni(s.alacak),
      })),
    );
  }, [mevcut.veri]);

  const kayitHesaplari = useMemo(() => (hesaplar.veri ?? []).filter((h) => h.kayit_yapilabilir && h.aktif), [hesaplar.veri]);
  const hesapAdi = useMemo(() => new Map((hesaplar.veri ?? []).map((h) => [h.kod, h])), [hesaplar.veri]);

  const kurus = satirlar.map((s) => ({ borc: kurusaCevir(s.borc) ?? 0, alacak: kurusaCevir(s.alacak) ?? 0 }));
  const borc = kurus.reduce((a, x) => a + x.borc, 0);
  const alacak = kurus.reduce((a, x) => a + x.alacak, 0);
  const fark = borc - alacak;

  const guncelle = (i: number, alan: keyof SatirTaslagi, deger: string) =>
    setSatirlar((ss) =>
      ss.map((s, j) => {
        if (j !== i) return s;
        const y = { ...s, [alan]: deger };
        // Bir tarafa tutar yazılınca öteki boşalır
        if (alan === 'borc' && deger) y.alacak = '';
        if (alan === 'alacak' && deger) y.borc = '';
        // Cari seçilince hesabı boşsa carinin varsayılan hesabı gelir
        if (alan === 'cari_id' && deger && !s.hesap) {
          const c = cariler.veri?.find((x) => x.id === deger);
          if (c?.varsayilan_hesap) y.hesap = `${c.varsayilan_hesap} ${hesapAdi.get(c.varsayilan_hesap)?.ad ?? ''}`.trim();
        }
        return y;
      }),
    );

  /** Farkı son satıra yazıp fişi dengeler */
  const dengele = () => {
    if (!fark) return;
    setSatirlar((ss) => [...ss, { ...bosSatir(), [fark > 0 ? 'alacak' : 'borc']: tutarMetni(Math.abs(fark)) }]);
  };

  const gonder = async (e: FormEvent) => {
    e.preventDefault();
    const dolu = satirlar.filter((s) => s.hesap || s.borc || s.alacak);
    const govde = {
      tarih,
      aciklama,
      belge_turu: belgeTuru || null,
      belge_no: belgeNo || null,
      belge_tarihi: belgeTarihi || null,
      satirlar: dolu.map((s) => ({
        hesap_kodu: kodAyikla(s.hesap),
        cari_id: s.cari_id || null,
        aciklama: s.aciklama || null,
        borc: kurusaCevir(s.borc) ?? 0,
        alacak: kurusaCevir(s.alacak) ?? 0,
      })),
    };
    const r = await calistir(
      () => (id ? api.put<Fis>(`/fisler/${id}`, govde) : api.post<Fis>('/fisler', govde)),
      id ? 'Taslak güncellendi' : 'Fiş taslak olarak kaydedildi; onay bekliyor',
    );
    if (r) git('/onay');
  };

  return (
    <>
      <header className="baslik">
        <h1>{id ? 'Taslak fişi düzelt' : 'Yeni yevmiye fişi'}</h1>
      </header>
      <Durum hata={hesaplar.hata ?? mevcut.hata} yukleniyor={!hesaplar.veri || (!!id && !mevcut.veri)}>
        <form onSubmit={gonder} className="fis-formu">
          <div className="izgara-4">
            <label>
              Tarih
              <input type="date" value={tarih} onChange={(e) => setTarih(e.target.value)} required />
            </label>
            <label className="genis-2">
              Açıklama
              <input value={aciklama} onChange={(e) => setAciklama(e.target.value)} placeholder="Ör. Aralık kirası" required />
            </label>
            <label>
              Belge türü
              <input value={belgeTuru} onChange={(e) => setBelgeTuru(e.target.value)} list="belge-turleri" placeholder="Fatura" />
            </label>
            <label>
              Belge no
              <input value={belgeNo} onChange={(e) => setBelgeNo(e.target.value)} />
            </label>
            <label>
              Belge tarihi
              <input type="date" value={belgeTarihi} onChange={(e) => setBelgeTarihi(e.target.value)} />
            </label>
          </div>
          <datalist id="belge-turleri">
            {['e-Fatura', 'e-Arşiv fatura', 'Kağıt fatura', 'Fiş', 'Dekont', 'Bordro', 'Mahsup'].map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
          <datalist id="hesap-listesi">
            {kayitHesaplari.map((h) => (
              <option key={h.kod} value={`${h.kod} ${h.ad}`} />
            ))}
          </datalist>

          <table className="tablo satir-tablosu">
            <thead>
              <tr>
                <th style={{ width: '30%' }}>Hesap</th>
                <th style={{ width: '18%' }}>Cari</th>
                <th>Satır açıklaması</th>
                <th className="sag" style={{ width: '12%' }}>
                  Borç (₺)
                </th>
                <th className="sag" style={{ width: '12%' }}>
                  Alacak (₺)
                </th>
                <th className="dar" />
              </tr>
            </thead>
            <tbody>
              {satirlar.map((s, i) => {
                const kod = kodAyikla(s.hesap);
                const gecersiz = !!kod && !kayitHesaplari.some((h) => h.kod === kod);
                return (
                  <tr key={i}>
                    <td>
                      <input
                        list="hesap-listesi"
                        value={s.hesap}
                        onChange={(e) => guncelle(i, 'hesap', e.target.value)}
                        placeholder="Kod veya ad yazın"
                        className={gecersiz ? 'gecersiz' : ''}
                        title={gecersiz ? 'Kayıt yapılabilir bir alt hesap seçin' : ''}
                      />
                    </td>
                    <td>
                      <select value={s.cari_id} onChange={(e) => guncelle(i, 'cari_id', e.target.value)}>
                        <option value="">—</option>
                        {(cariler.veri ?? [])
                          .filter((c) => c.aktif)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.unvan}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td>
                      <input value={s.aciklama} onChange={(e) => guncelle(i, 'aciklama', e.target.value)} />
                    </td>
                    <td>
                      <input className="sag" inputMode="decimal" value={s.borc} onChange={(e) => guncelle(i, 'borc', e.target.value)} />
                    </td>
                    <td>
                      <input className="sag" inputMode="decimal" value={s.alacak} onChange={(e) => guncelle(i, 'alacak', e.target.value)} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="dugme hayalet kucuk"
                        aria-label="Satırı sil"
                        disabled={satirlar.length <= 2}
                        onClick={() => setSatirlar((ss) => ss.filter((_, j) => j !== i))}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>
                  <button type="button" className="dugme kucuk" onClick={() => setSatirlar((ss) => [...ss, bosSatir()])}>
                    + Satır ekle
                  </button>
                  {fark !== 0 && (
                    <button type="button" className="dugme kucuk" onClick={dengele} style={{ marginLeft: 8 }}>
                      Farkı yeni satıra yaz
                    </button>
                  )}
                </td>
                <td className="sag">{tl(borc)}</td>
                <td className="sag">{tl(alacak)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
          <div className="fis-alt">
            {fark === 0 ? (
              <span className="dengeli">Fiş dengeli</span>
            ) : (
              <span className="dengesiz">
                Fark: {tl(Math.abs(fark))} ({fark > 0 ? 'borç fazla' : 'alacak fazla'})
              </span>
            )}
            <div className="eylemler">
              <button type="button" className="dugme" onClick={() => history.back()}>
                Vazgeç
              </button>
              <button className="dugme ana" disabled={mesgul || fark !== 0 || borc === 0}>
                Taslak olarak kaydet
              </button>
            </div>
          </div>
          <p className="soluk kucuk-yazi">Kaydedilen fiş onay bekleyenlere düşer; onaylanana kadar deftere ve raporlara girmez.</p>
        </form>
      </Durum>
    </>
  );
}

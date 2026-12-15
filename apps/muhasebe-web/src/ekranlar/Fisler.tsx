import { useState } from 'react';
import type { Fis } from '@marangoz/shared';
import { api, trTarih, trZaman, dosyaAc } from '../api';
import { DurumRozeti, Durum, HAZIRLAYAN_ADI, KAYNAK_ADI, Modal, Tutar, useIslem, useVeri, useYetki, useBildirim } from '../ortak';

export function Fisler({ onayModu }: { onayModu?: boolean }) {
  const [durum, setDurum] = useState('');
  const [kaynak, setKaynak] = useState('');
  const [arama, setArama] = useState('');
  const [sayfa, setSayfa] = useState(1);
  const [secili, setSecili] = useState<Set<string>>(new Set());
  const [acik, setAcik] = useState<string | null>(null);
  const onaylayabilir = useYetki('defter.onayla');
  const { mesgul, calistir } = useIslem();
  const bildir = useBildirim();

  const q = new URLSearchParams({ limit: '50', sayfa: String(sayfa) });
  if (onayModu) q.set('durum', 'taslak');
  else if (durum) q.set('durum', durum);
  if (kaynak) q.set('kaynak', kaynak);
  if (arama.trim()) q.set('arama', arama.trim());
  const { veri, hata, yukleniyor, yenile } = useVeri<{ fisler: Fis[]; toplam: number }>(`/fisler?${q}`);

  const sec = (id: string) =>
    setSecili((s) => {
      const y = new Set(s);
      if (y.has(id)) y.delete(id);
      else y.add(id);
      return y;
    });

  const topluOnay = async () => {
    const r = await calistir(() => api.post<Array<{ id: string; hata?: string }>>('/fisler/toplu-onay', { idler: [...secili] }));
    if (!r) return;
    const hatali = r.filter((x) => x.hata);
    bildir(
      hatali.length ? `${r.length - hatali.length} fiş onaylandı, ${hatali.length} fiş onaylanamadı: ${hatali[0].hata}` : `${r.length} fiş onaylandı`,
      hatali.length ? 'hata' : 'basari',
    );
    setSecili(new Set());
    yenile();
  };

  const fisler = veri?.fisler ?? [];
  const sayfaSayisi = Math.max(1, Math.ceil((veri?.toplam ?? 0) / 50));

  return (
    <>
      <header className="baslik">
        <h1>{onayModu ? 'Onay bekleyenler' : 'Yevmiye fişleri'}</h1>
        {onayModu && onaylayabilir && (
          <div className="satir-araci">
            {fisler.length > 0 && (
              <button className="dugme" onClick={() => setSecili(secili.size === fisler.length ? new Set() : new Set(fisler.map((f) => f.id)))}>
                {secili.size === fisler.length ? 'Seçimi kaldır' : 'Tümünü seç'}
              </button>
            )}
            <button className="dugme ana" disabled={!secili.size || mesgul} onClick={topluOnay}>
              Seçilenleri onayla ({secili.size})
            </button>
          </div>
        )}
      </header>
      {onayModu && (
        <p className="soluk">
          Bu fişler deftere henüz girmedi. Her fişin gerekçesini ve satırlarını kontrol edip onaylayın; onaylanan fiş yevmiye numarası alır ve
          bir daha değiştirilemez.
        </p>
      )}
      {!onayModu && (
        <div className="suzgec">
          <select value={durum} onChange={(e) => (setDurum(e.target.value), setSayfa(1))}>
            <option value="">Tüm durumlar</option>
            <option value="onayli">Onaylı</option>
            <option value="taslak">Onay bekleyen</option>
            <option value="reddedildi">Reddedilen</option>
          </select>
          <select value={kaynak} onChange={(e) => (setKaynak(e.target.value), setSayfa(1))}>
            <option value="">Tüm kaynaklar</option>
            {Object.entries(KAYNAK_ADI).map(([k, ad]) => (
              <option key={k} value={k}>
                {ad}
              </option>
            ))}
          </select>
          <input placeholder="Açıklama, belge no veya yevmiye no ara" value={arama} onChange={(e) => (setArama(e.target.value), setSayfa(1))} />
        </div>
      )}
      <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
        {fisler.length === 0 ? (
          <div className="bos-durum">{onayModu ? 'Onay bekleyen fiş yok.' : 'Fiş bulunamadı.'}</div>
        ) : (
          <table className="tablo tiklanir">
            <thead>
              <tr>
                {onayModu && onaylayabilir && <th className="dar" />}
                <th className="dar">Yev. no</th>
                <th className="dar">Tarih</th>
                <th>Açıklama</th>
                <th className="dar">Kaynak</th>
                <th className="dar">Durum</th>
                <th className="sag">Tutar</th>
              </tr>
            </thead>
            <tbody>
              {fisler.map((f) => (
                <tr key={f.id} onClick={() => setAcik(f.id)}>
                  {onayModu && onaylayabilir && (
                    <td onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={secili.has(f.id)} onChange={() => sec(f.id)} aria-label="Seç" />
                    </td>
                  )}
                  <td>{f.yevmiye_no ?? '—'}</td>
                  <td>{trTarih(f.tarih)}</td>
                  <td>
                    {f.aciklama}
                    {f.inceleme_notu && f.durum === 'taslak' && <span className="isaret dikkat" title={f.inceleme_notu}>İncele</span>}
                  </td>
                  <td>{KAYNAK_ADI[f.kaynak]}</td>
                  <td>
                    <DurumRozeti d={f.durum} />
                  </td>
                  <td className="sag">
                    <Tutar k={f.borc_toplami} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {sayfaSayisi > 1 && (
          <div className="sayfalama">
            <button className="dugme" disabled={sayfa <= 1} onClick={() => setSayfa(sayfa - 1)}>
              Önceki
            </button>
            <span>
              {sayfa} / {sayfaSayisi}
            </span>
            <button className="dugme" disabled={sayfa >= sayfaSayisi} onClick={() => setSayfa(sayfa + 1)}>
              Sonraki
            </button>
          </div>
        )}
      </Durum>
      {acik && (
        <FisDetay
          id={acik}
          kapat={() => setAcik(null)}
          degisti={() => {
            setSecili((s) => {
              const y = new Set(s);
              y.delete(acik);
              return y;
            });
            yenile();
          }}
          ac={setAcik}
        />
      )}
    </>
  );
}

export function FisDetay({ id, kapat, degisti, ac }: { id: string; kapat: () => void; degisti: () => void; ac: (id: string) => void }) {
  const { veri: f, hata, yenile } = useVeri<Fis>(`/fisler/${id}`);
  const gecmis = useVeri<Array<{ islem: string; aktor_turu: string; kullanici_adi: string | null; zaman: string }>>(`/fisler/${id}/gecmis`);
  const [redSebebi, setRedSebebi] = useState<string | null>(null);
  const onaylayabilir = useYetki('defter.onayla');
  const yazabilir = useYetki('defter.yaz');
  const { mesgul, calistir } = useIslem();

  const islem = async (fn: () => Promise<unknown>, mesaj: string) => {
    if ((await calistir(fn, mesaj)) !== undefined) {
      yenile();
      gecmis.yenile();
      degisti();
    }
  };

  return (
    <Modal baslik={f ? (f.yevmiye_no ? `Yevmiye ${f.yevmiye_no}` : 'Taslak fiş') : 'Fiş'} kapat={kapat} genis>
      <Durum hata={hata} yukleniyor={!f}>
        {f && (
          <>
            <div className="fis-ust">
              <div>
                <h3 className="fis-aciklama">{f.aciklama}</h3>
                <div className="soluk">
                  {trTarih(f.tarih)} · {KAYNAK_ADI[f.kaynak]}
                  {f.belge_no && ` · ${f.belge_turu ?? 'Belge'} ${f.belge_no}`}
                  {f.belge_tarihi && ` (${trTarih(f.belge_tarihi)})`}
                </div>
                {f.belge_id && (
                  <button className="baglanti" onClick={() => calistir(() => dosyaAc(`/belgeler/${f.belge_id}/icerik`))}>
                    Belgeyi aç: {f.belge_adi}
                  </button>
                )}
              </div>
              <DurumRozeti d={f.durum} />
            </div>

            {f.gerekce && (
              <div className="kutu bilgi">
                <strong>{HAZIRLAYAN_ADI[f.hazirlayan_turu]} neden böyle kaydetti</strong>
                <p>{f.gerekce}</p>
              </div>
            )}
            {f.inceleme_notu && f.durum === 'taslak' && (
              <div className="kutu dikkat">
                <strong>Kontrol edin</strong>
                <p>{f.inceleme_notu}</p>
              </div>
            )}
            {f.red_sebebi && (
              <div className="kutu hata">
                <strong>Red sebebi</strong>
                <p>{f.red_sebebi}</p>
              </div>
            )}

            <table className="tablo">
              <thead>
                <tr>
                  <th className="dar">Hesap</th>
                  <th>Açıklama</th>
                  <th className="sag">Borç</th>
                  <th className="sag">Alacak</th>
                </tr>
              </thead>
              <tbody>
                {f.satirlar!.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <a href={`#/raporlar?sekme=ekstre&kod=${s.hesap_kodu}`} onClick={kapat}>
                        {s.hesap_kodu}
                      </a>
                    </td>
                    <td>
                      {s.hesap_adi}
                      {s.cari_unvan && <span className="soluk"> · {s.cari_unvan}</span>}
                      {s.aciklama && <div className="soluk kucuk-yazi">{s.aciklama}</div>}
                    </td>
                    <td className="sag">
                      <Tutar k={s.borc} />
                    </td>
                    <td className="sag">
                      <Tutar k={s.alacak} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2}>Toplam</td>
                  <td className="sag">
                    <Tutar k={f.borc_toplami} />
                  </td>
                  <td className="sag">
                    <Tutar k={f.alacak_toplami} />
                  </td>
                </tr>
              </tfoot>
            </table>

            {f.ters_kaydi_fis_id && (
              <p>
                Bu fiş bir ters kayıttır.{' '}
                <button className="baglanti" onClick={() => ac(f.ters_kaydi_fis_id!)}>
                  Düzeltilen fişi aç
                </button>
              </p>
            )}
            {f.ters_kayit_id && (
              <p>
                Bu fişin ters kaydı var.{' '}
                <button className="baglanti" onClick={() => ac(f.ters_kayit_id!)}>
                  Ters kaydı aç
                </button>
              </p>
            )}

            {redSebebi !== null ? (
              <div className="red-formu">
                <input placeholder="Red sebebi (zorunlu)" value={redSebebi} onChange={(e) => setRedSebebi(e.target.value)} autoFocus />
                <button className="dugme" onClick={() => setRedSebebi(null)}>
                  Vazgeç
                </button>
                <button
                  className="dugme tehlike"
                  disabled={!redSebebi.trim() || mesgul}
                  onClick={() => islem(() => api.post(`/fisler/${f.id}/reddet`, { sebep: redSebebi }), 'Fiş reddedildi').then(() => setRedSebebi(null))}
                >
                  Reddet
                </button>
              </div>
            ) : (
              <div className="eylemler">
                {f.durum === 'taslak' && yazabilir && (
                  <a className="dugme" href={`#/fis/duzelt/${f.id}`} onClick={kapat}>
                    Düzelt
                  </a>
                )}
                {f.durum === 'taslak' && onaylayabilir && (
                  <>
                    <button className="dugme tehlike-cizgi" onClick={() => setRedSebebi('')}>
                      Reddet
                    </button>
                    <button className="dugme ana" disabled={mesgul} onClick={() => islem(() => api.post(`/fisler/${f.id}/onayla`), 'Fiş onaylandı ve deftere geçti')}>
                      Onayla
                    </button>
                  </>
                )}
                {f.durum === 'onayli' && yazabilir && !f.ters_kayit_id && f.kaynak !== 'ters_kayit' && (
                  <button
                    className="dugme"
                    disabled={mesgul}
                    onClick={async () => {
                      const t = await calistir(() => api.post<Fis>(`/fisler/${f.id}/ters-kayit`, {}), 'Ters kayıt taslağı hazırlandı; onaylanınca etkili olur');
                      if (t) {
                        degisti();
                        ac(t.id);
                      }
                    }}
                  >
                    Ters kayıtla düzelt
                  </button>
                )}
              </div>
            )}

            {gecmis.veri && (
              <details className="gecmis">
                <summary>İşlem geçmişi</summary>
                <ul>
                  {gecmis.veri.map((g, i) => (
                    <li key={i}>
                      {trZaman(g.zaman)} · {g.islem.replace(/_/g, ' ')} · {g.kullanici_adi ?? HAZIRLAYAN_ADI[g.aktor_turu] ?? g.aktor_turu}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </Durum>
    </Modal>
  );
}

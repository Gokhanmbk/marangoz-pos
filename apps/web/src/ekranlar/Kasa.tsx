import { useState } from 'react';
import { ODEME_YONTEMI_ADLARI, kurusaCevir, tl, type Vardiya, type VardiyaRaporu } from '@marangoz/shared';
import { api } from '../api';
import { useIslem } from '../bilesenler/Islem';
import { Modal } from '../bilesenler/Modal';
import { Tuslar } from '../bilesenler/Tuslar';
import { saat, useKaynak } from '../kancalar';
import { useOturum } from '../Uygulama';

const HAREKET_ADI: Record<string, string> = {
  masraf: 'Masraf',
  avans: 'Personel avansı',
  bankaya_yatirma: 'Bankaya yatırma',
  para_girisi: 'Kasaya para girişi',
};

export function Kasa() {
  const { yetkili } = useOturum();
  const islem = useIslem();
  const { veri, yukle } = useKaynak<{ vardiya: Vardiya | null }>('/vardiya/aktif', (o) => o.tip === 'vardiya');
  const vardiya = veri?.vardiya;
  const { veri: rapor } = useKaynak<VardiyaRaporu>(
    vardiya && yetkili('rapor.gor') ? `/vardiya/${vardiya.id}/rapor` : null,
    (o) => o.tip === 'salon' || o.tip === 'vardiya',
  );
  const [modal, setModal] = useState<null | 'ac' | 'kapat' | 'hareket'>(null);
  const [kapanis, setKapanis] = useState<{ beklenen_nakit: number; sayilan_nakit: number; fark: number } | null>(null);

  if (!veri) return <div className="ortala">Yükleniyor…</div>;

  return (
    <div className="kasa">
      <div className="kasa-ust">
        {vardiya ? (
          <>
            <div>
              <h2>Vardiya açık</h2>
              <span className="kucuk-metin">
                {vardiya.acan_adi} · {new Date(vardiya.acilis_zamani).toLocaleString('tr-TR')} · açılış nakdi {tl(vardiya.acilis_nakdi)}
              </span>
            </div>
            <div className="satir-dugmeler">
              {yetkili('kasa.hareket') && (
                <button className="dugme" onClick={() => setModal('hareket')}>
                  Kasa hareketi
                </button>
              )}
              {yetkili('vardiya.yonet') && (
                <button className="dugme kirmizi" onClick={() => setModal('kapat')}>
                  Gün sonu / Vardiya kapat
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div>
              <h2>Vardiya kapalı</h2>
              <span className="kucuk-metin">Ödeme almak için vardiya açılmalı.</span>
            </div>
            {yetkili('vardiya.yonet') && (
              <button className="dugme ana" onClick={() => setModal('ac')}>
                Vardiya aç
              </button>
            )}
          </>
        )}
      </div>

      {kapanis && (
        <div className={`uyari ${kapanis.fark === 0 ? '' : 'kirmizi'}`}>
          Vardiya kapandı. Beklenen nakit {tl(kapanis.beklenen_nakit)}, sayılan {tl(kapanis.sayilan_nakit)},{' '}
          {kapanis.fark === 0 ? 'kasa tuttu.' : kapanis.fark > 0 ? `kasa fazlası ${tl(kapanis.fark)}.` : `kasa açığı ${tl(-kapanis.fark)}.`}
        </div>
      )}

      {rapor && <RaporGorunumu r={rapor} />}

      {modal === 'ac' && (
        <TutarModal
          baslik="Vardiya aç"
          etiket="Kasadaki açılış nakdi"
          dugme="Vardiyayı aç"
          kapat={() => setModal(null)}
          onayla={async (t) => {
            if (await islem(() => api.post('/vardiya/ac', { acilis_nakdi: t }), 'Vardiya açıldı')) {
              setKapanis(null);
              setModal(null);
              yukle();
            }
          }}
        />
      )}
      {modal === 'kapat' && (
        <TutarModal
          baslik="Gün sonu: kasa sayımı"
          etiket="Kasada sayılan nakit"
          dugme="Vardiyayı kapat"
          aciklama="Tüm masaların hesabı kapatılmış olmalı. Yazar kasa Z raporlarını ayrıca alın."
          kapat={() => setModal(null)}
          onayla={async (t) => {
            const r = await islem(() => api.post<typeof kapanis>('/vardiya/kapat', { sayilan_nakit: t }));
            if (r) {
              setKapanis(r);
              setModal(null);
              yukle();
            }
          }}
        />
      )}
      {modal === 'hareket' && <HareketModal kapat={() => setModal(null)} />}
    </div>
  );
}

function RaporGorunumu({ r }: { r: VardiyaRaporu }) {
  return (
    <div className="rapor">
      <div className="kartlar">
        <div className="kart">
          <span>Ciro</span>
          <strong>{tl(r.ciro)}</strong>
          <small>{r.adisyon_sayisi} kapanan hesap</small>
        </div>
        <div className="kart">
          <span>Kasada olması gereken nakit</span>
          <strong>{tl(r.beklenen_nakit)}</strong>
        </div>
        <div className="kart">
          <span>Açık masalar</span>
          <strong>{r.acik_adisyon_sayisi}</strong>
        </div>
        <div className="kart">
          <span>İkram / İndirim / İptal</span>
          <strong>
            {tl(r.ikram_toplami)} / {tl(r.indirim_toplami)} / {tl(r.iptal_toplami)}
          </strong>
        </div>
      </div>

      <div className="rapor-izgara">
        <section>
          <h3>Ödeme tipleri</h3>
          <table className="tablo">
            <tbody>
              {r.odeme_dokumu.map((o) => (
                <tr key={o.yontem}>
                  <td>{ODEME_YONTEMI_ADLARI[o.yontem]}</td>
                  <td className="sag">{o.adet} işlem</td>
                  <td className="sag">{tl(o.tutar)}</td>
                </tr>
              ))}
              {r.odeme_dokumu.length === 0 && (
                <tr>
                  <td>Henüz ödeme yok</td>
                </tr>
              )}
            </tbody>
          </table>
          {r.okc_dokumu.length > 0 && (
            <>
              <h3>Yazar kasa POS</h3>
              <p className="kucuk-metin">Her cihazın Z raporu bu tutarlarla karşılaştırılmalı.</p>
              <table className="tablo">
                <thead>
                  <tr>
                    <th>Cihaz</th>
                    <th className="sag">Fiş</th>
                    <th className="sag">Nakit</th>
                    <th className="sag">Kart, yemek k.</th>
                    <th className="sag">Toplam</th>
                    <th>Z no</th>
                  </tr>
                </thead>
                <tbody>
                  {r.okc_dokumu.map((k) => (
                    <tr key={k.id}>
                      <td>{k.ad}</td>
                      <td className="sag">{k.fis_sayisi}</td>
                      <td className="sag">{tl(k.nakit)}</td>
                      <td className="sag">{tl(k.kart)}</td>
                      <td className="sag">{tl(k.tutar)}</td>
                      <td>{k.z_nolari.join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <h3>KDV dökümü</h3>
          <table className="tablo">
            <thead>
              <tr>
                <th>Oran</th>
                <th className="sag">Matrah</th>
                <th className="sag">KDV</th>
              </tr>
            </thead>
            <tbody>
              {r.kdv_dokumu.map((k) => (
                <tr key={k.oran}>
                  <td>%{k.oran}</td>
                  <td className="sag">{tl(k.matrah)}</td>
                  <td className="sag">{tl(k.kdv)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section>
          <h3>En çok satanlar</h3>
          <table className="tablo">
            <tbody>
              {r.en_cok_satanlar.map((u) => (
                <tr key={u.urun_adi}>
                  <td>{u.urun_adi}</td>
                  <td className="sag">{u.miktar} adet</td>
                  <td className="sag">{tl(u.tutar)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Personel</h3>
          <table className="tablo">
            <tbody>
              {r.personel.map((p) => (
                <tr key={p.ad}>
                  <td>{p.ad}</td>
                  <td className="sag">{p.adisyon_sayisi} hesap</td>
                  <td className="sag">{tl(p.ciro)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section>
          <h3>Kasa hareketleri</h3>
          <table className="tablo">
            <tbody>
              {r.kasa_hareketleri.map((h, i) => (
                <tr key={i}>
                  <td>{saat(h.zaman)}</td>
                  <td>
                    {HAREKET_ADI[h.tur]}
                    <div className="kucuk-metin">{h.aciklama}</div>
                  </td>
                  <td className="sag">
                    {h.tur === 'para_girisi' ? '+' : '−'}
                    {tl(h.tutar)}
                  </td>
                </tr>
              ))}
              {r.kasa_hareketleri.length === 0 && (
                <tr>
                  <td>Kasa hareketi yok</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}

function TutarModal(p: { baslik: string; etiket: string; dugme: string; aciklama?: string; kapat: () => void; onayla: (t: number) => void }) {
  const [metin, setMetin] = useState('');
  const t = metin ? kurusaCevir(metin) : 0;
  return (
    <Modal
      baslik={p.baslik}
      kapat={p.kapat}
      alt={
        <button className="dugme ana" disabled={t == null} onClick={() => p.onayla(t!)}>
          {p.dugme}
        </button>
      }
    >
      {p.aciklama && <p className="aciklama">{p.aciklama}</p>}
      <div className="tutar-alani odak">
        <span>{p.etiket}</span>
        <strong>{metin ? `${metin} ₺` : '0 ₺'}</strong>
      </div>
      <Tuslar virgul deger={metin} degistir={setMetin} />
    </Modal>
  );
}

function HareketModal({ kapat }: { kapat: () => void }) {
  const islem = useIslem();
  const [tur, setTur] = useState<keyof typeof HAREKET_ADI>('masraf');
  const [metin, setMetin] = useState('');
  const [aciklama, setAciklama] = useState('');
  const t = metin ? kurusaCevir(metin) : null;
  return (
    <Modal
      baslik="Kasa hareketi"
      kapat={kapat}
      alt={
        <button
          className="dugme ana"
          disabled={!t || !aciklama.trim()}
          onClick={async () => {
            if (await islem(() => api.post('/vardiya/kasa-hareketi', { tur, tutar: t, aciklama }), 'Kaydedildi')) kapat();
          }}
        >
          Kaydet
        </button>
      }
    >
      <div className="secenek-dugmeler">
        {Object.entries(HAREKET_ADI).map(([k, v]) => (
          <button key={k} className={`secenek ${tur === k ? 'secili' : ''}`} onClick={() => setTur(k)}>
            {v}
          </button>
        ))}
      </div>
      <label className="alan">
        <span>Açıklama</span>
        <input value={aciklama} maxLength={300} onChange={(e) => setAciklama(e.target.value)} placeholder="ör. pazardan sebze" />
      </label>
      <div className="tutar-alani odak">
        <span>Tutar</span>
        <strong>{metin ? `${metin} ₺` : '0 ₺'}</strong>
      </div>
      <Tuslar virgul deger={metin} degistir={setMetin} />
    </Modal>
  );
}

import { useState, type FormEvent } from 'react';
import type { Cari, CariTuru, Ekstre, Hesap } from '@marangoz/shared';
import { api, bugun, trTarih } from '../api';
import { Durum, Modal, TarihAraligi, Tutar, useIslem, useVeri, useYetki } from '../ortak';

const TUR_ADI: Record<CariTuru, string> = { tedarikci: 'Tedarikçi', musteri: 'Müşteri', diger: 'Diğer' };

export function Cariler() {
  const [tur, setTur] = useState('');
  const { veri, hata, yukleniyor, yenile } = useVeri<Cari[]>(`/cariler${tur ? `?tur=${tur}` : ''}`);
  const [duzenle, setDuzenle] = useState<Partial<Cari> | null>(null);
  const [ekstre, setEkstre] = useState<Cari | null>(null);
  const yazabilir = useYetki('defter.yaz');

  return (
    <>
      <header className="baslik">
        <h1>Cariler</h1>
        {yazabilir && (
          <button className="dugme ana" onClick={() => setDuzenle({ tur: 'tedarikci', vade_gun: 30 })}>
            + Yeni cari
          </button>
        )}
      </header>
      <div className="suzgec">
        <select value={tur} onChange={(e) => setTur(e.target.value)}>
          <option value="">Tüm cariler</option>
          {Object.entries(TUR_ADI).map(([k, a]) => (
            <option key={k} value={k}>
              {a}
            </option>
          ))}
        </select>
      </div>
      <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
        {veri?.length === 0 ? (
          <div className="bos-durum">Henüz cari yok. Kahve, süt, sebze tedarikçilerinizi ekleyerek başlayın.</div>
        ) : (
          <table className="tablo tiklanir">
            <thead>
              <tr>
                <th>Ünvan</th>
                <th className="dar">Tür</th>
                <th className="dar">Vergi no</th>
                <th className="dar">Vade</th>
                <th className="sag">Bakiye</th>
                <th className="dar" />
              </tr>
            </thead>
            <tbody>
              {veri?.map((c) => (
                <tr key={c.id} onClick={() => setEkstre(c)} className={c.aktif ? '' : 'pasif'}>
                  <td>{c.unvan}</td>
                  <td>{TUR_ADI[c.tur]}</td>
                  <td>{c.vkn_tckn}</td>
                  <td>{c.vade_gun ? `${c.vade_gun} gün` : 'Peşin'}</td>
                  <td className="sag">
                    <Tutar k={Math.abs(c.bakiye)} bos="0,00 ₺" />
                    {c.bakiye !== 0 && <div className="soluk kucuk-yazi">{c.bakiye < 0 ? 'borcumuz' : 'alacağımız'}</div>}
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {yazabilir && (
                      <button className="dugme kucuk" onClick={() => setDuzenle(c)}>
                        Düzenle
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Durum>
      {duzenle && <CariFormu cari={duzenle} kapat={() => setDuzenle(null)} kaydedildi={() => (setDuzenle(null), yenile())} />}
      {ekstre && <CariEkstresi cari={ekstre} kapat={() => setEkstre(null)} />}
    </>
  );
}

function CariFormu({ cari, kapat, kaydedildi }: { cari: Partial<Cari>; kapat: () => void; kaydedildi: () => void }) {
  const [c, setC] = useState<Partial<Cari>>(cari);
  const hesaplar = useVeri<Hesap[]>('/hesaplar');
  const { mesgul, calistir } = useIslem();
  const alan = (k: keyof Cari) => ({
    value: (c[k] as string | number | undefined) ?? '',
    onChange: (e: { target: { value: string } }) => setC({ ...c, [k]: e.target.value }),
  });

  const gonder = async (e: FormEvent) => {
    e.preventDefault();
    const { id, bakiye, ...govde } = c as Cari;
    const temiz = { ...govde, vade_gun: Number(govde.vade_gun) || 0, varsayilan_hesap: govde.varsayilan_hesap || null };
    const r = await calistir(() => (id ? api.patch(`/cariler/${id}`, temiz) : api.post('/cariler', temiz)), 'Cari kaydedildi');
    if (r) kaydedildi();
  };

  return (
    <Modal baslik={c.id ? 'Cariyi düzenle' : 'Yeni cari'} kapat={kapat}>
      <form onSubmit={gonder} className="form-izgara">
        <label>
          Tür
          <select {...alan('tur')}>
            {Object.entries(TUR_ADI).map(([k, a]) => (
              <option key={k} value={k}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label className="genis-2">
          Ünvan
          <input {...alan('unvan')} required />
        </label>
        <label>
          Vergi no / T.C. kimlik no
          <input {...alan('vkn_tckn')} inputMode="numeric" />
        </label>
        <label>
          Vergi dairesi
          <input {...alan('vergi_dairesi')} />
        </label>
        <label>
          Telefon
          <input {...alan('telefon')} />
        </label>
        <label>
          E-posta
          <input {...alan('eposta')} type="email" />
        </label>
        <label className="genis-2">
          IBAN
          <input {...alan('iban')} />
        </label>
        <label>
          Vade (gün)
          <input {...alan('vade_gun')} type="number" min={0} />
        </label>
        <label>
          Kayıt hesabı
          <select {...alan('varsayilan_hesap')}>
            <option value="">Türüne göre</option>
            {(hesaplar.veri ?? [])
              .filter((h) => h.kayit_yapilabilir && /^(120|127|136|159|195|320|331|335)\./.test(h.kod))
              .map((h) => (
                <option key={h.kod} value={h.kod}>
                  {h.kod} {h.ad}
                </option>
              ))}
          </select>
        </label>
        <label className="genis-2">
          Adres
          <input {...alan('adres')} />
        </label>
        <label className="genis-2">
          Not
          <input {...alan('notu')} />
        </label>
        {c.id && (
          <label className="onay-kutusu genis-2">
            <input type="checkbox" checked={c.aktif ?? true} onChange={(e) => setC({ ...c, aktif: e.target.checked })} /> Aktif
          </label>
        )}
        <div className="eylemler genis-2">
          <button type="button" className="dugme" onClick={kapat}>
            Vazgeç
          </button>
          <button className="dugme ana" disabled={mesgul}>
            Kaydet
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CariEkstresi({ cari, kapat }: { cari: Cari; kapat: () => void }) {
  const [aralik, setAralik] = useState<[string, string]>([`${bugun().slice(0, 4)}-01-01`, bugun()]);
  const { veri, hata } = useVeri<Ekstre>(`/cariler/${cari.id}/ekstre?bas=${aralik[0]}&bit=${aralik[1]}`);
  return (
    <Modal baslik={`${cari.unvan} ekstresi`} kapat={kapat} genis>
      <TarihAraligi bas={aralik[0]} bit={aralik[1]} degis={(a, b) => setAralik([a, b])} />
      <Durum hata={hata} yukleniyor={!veri}>
        {veri && <EkstreTablosu e={veri} />}
      </Durum>
    </Modal>
  );
}

export function EkstreTablosu({ e }: { e: Ekstre }) {
  return (
    <table className="tablo">
      <thead>
        <tr>
          <th className="dar">Tarih</th>
          <th className="dar">Yev.</th>
          <th>Açıklama</th>
          <th className="sag">Borç</th>
          <th className="sag">Alacak</th>
          <th className="sag">Bakiye</th>
        </tr>
      </thead>
      <tbody>
        <tr className="devir">
          <td colSpan={5}>Devreden bakiye</td>
          <td className="sag">
            <Tutar k={e.devir} bos="0,00 ₺" />
          </td>
        </tr>
        {e.satirlar.map((s, i) => (
          <tr key={i}>
            <td>{trTarih(s.tarih)}</td>
            <td>{s.yevmiye_no}</td>
            <td>{s.aciklama}</td>
            <td className="sag">
              <Tutar k={s.borc} />
            </td>
            <td className="sag">
              <Tutar k={s.alacak} />
            </td>
            <td className="sag">
              <Tutar k={s.bakiye} bos="0,00 ₺" />
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={5}>Bakiye (borç − alacak)</td>
          <td className="sag">
            <Tutar k={e.bakiye} bos="0,00 ₺" />
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

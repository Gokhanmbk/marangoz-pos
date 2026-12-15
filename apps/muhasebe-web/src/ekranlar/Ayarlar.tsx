import { useEffect, useState, type FormEvent } from 'react';
import type { AjanDurumu, Hesap, MuhasebeAyarlari, MuhasebeKullanici, MuhasebeRolu } from '@marangoz/shared';
import { MUHASEBE_ROL_ADLARI } from '@marangoz/shared';
import { api, usd } from '../api';
import { Durum, Modal, useIslem, useVeri, useYetki } from '../ortak';

export function Ayarlar() {
  const ayarYetkisi = useYetki('ayar.yonet');
  const kullaniciYetkisi = useYetki('kullanici.yonet');
  return (
    <>
      <header className="baslik">
        <h1>Ayarlar</h1>
      </header>
      <IsletmeAyarlari duzenlenebilir={ayarYetkisi} />
      <ClaudeAyarlari duzenlenebilir={ayarYetkisi} />
      {kullaniciYetkisi && <Kullanicilar />}
      <KurulumBilgisi />
    </>
  );
}

function IsletmeAyarlari({ duzenlenebilir }: { duzenlenebilir: boolean }) {
  const { veri, hata } = useVeri<MuhasebeAyarlari>('/ayarlar');
  const hesaplar = useVeri<Hesap[]>('/hesaplar');
  const [a, setA] = useState<MuhasebeAyarlari | null>(null);
  const { mesgul, calistir } = useIslem();
  useEffect(() => setA(veri), [veri]);

  const gonder = async (e: FormEvent) => {
    e.preventDefault();
    if (!a) return;
    // Claude ayarları kendi bölümünde kaydedilir
    const { ajanlar_acik: _1, ajan_aylik_butce_usd: _2, ...isletme } = a;
    const r = await calistir(() => api.patch<MuhasebeAyarlari>('/ayarlar', isletme), 'Ayarlar kaydedildi');
    if (r) setA(r);
  };

  return (
    <section className="bolum">
      <h2>İşletme ve aktarım</h2>
      <Durum hata={hata} yukleniyor={!a}>
        {a && (
          <form onSubmit={gonder} className="form-izgara">
            <label className="genis-2">
              Ünvan
              <input value={a.isletme_unvani} disabled={!duzenlenebilir} onChange={(e) => setA({ ...a, isletme_unvani: e.target.value })} />
            </label>
            <label>
              Vergi dairesi
              <input value={a.vergi_dairesi} disabled={!duzenlenebilir} onChange={(e) => setA({ ...a, vergi_dairesi: e.target.value })} />
            </label>
            <label>
              Vergi no
              <input value={a.vergi_no} disabled={!duzenlenebilir} onChange={(e) => setA({ ...a, vergi_no: e.target.value })} />
            </label>
            <label className="genis-2">
              Havale tahsilatları ve bankaya yatırılan nakit hangi hesaba?
              <select value={a.varsayilan_banka_hesabi} disabled={!duzenlenebilir} onChange={(e) => setA({ ...a, varsayilan_banka_hesabi: e.target.value })}>
                {(hesaplar.veri ?? [])
                  .filter((h) => h.kod.startsWith('102.') && h.kayit_yapilabilir)
                  .map((h) => (
                    <option key={h.kod} value={h.kod}>
                      {h.kod} {h.ad}
                    </option>
                  ))}
              </select>
            </label>
            <label className="onay-kutusu genis-2">
              <input type="checkbox" checked={a.pos_otomatik_onay} disabled={!duzenlenebilir} onChange={(e) => setA({ ...a, pos_otomatik_onay: e.target.checked })} />
              POS satış fişi tahsilatla tutuyorsa onay beklemeden deftere geçsin
            </label>
            {duzenlenebilir && (
              <div className="eylemler genis-2">
                <button className="dugme ana" disabled={mesgul}>
                  Kaydet
                </button>
              </div>
            )}
          </form>
        )}
      </Durum>
    </section>
  );
}

function Kullanicilar() {
  const { veri, hata, yenile } = useVeri<MuhasebeKullanici[]>('/kullanicilar');
  const [form, setForm] = useState<Partial<MuhasebeKullanici> & { sifre?: string } | null>(null);
  const { mesgul, calistir } = useIslem();

  const gonder = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const r = form.id
      ? await calistir(() => api.patch(`/kullanicilar/${form.id}`, { ad: form.ad, rol: form.rol, aktif: form.aktif, sifre: form.sifre || undefined }), 'Kullanıcı güncellendi')
      : await calistir(() => api.post('/kullanicilar', form), 'Kullanıcı eklendi');
    if (r) {
      setForm(null);
      yenile();
    }
  };

  return (
    <section className="bolum">
      <div className="baslik">
        <h2>Kullanıcılar</h2>
        <button className="dugme" onClick={() => setForm({ rol: 'muhasebeci', aktif: true })}>
          + Kullanıcı ekle
        </button>
      </div>
      <Durum hata={hata} yukleniyor={!veri}>
        <table className="tablo">
          <thead>
            <tr>
              <th>Ad</th>
              <th>Kullanıcı adı</th>
              <th>Rol</th>
              <th className="dar" />
            </tr>
          </thead>
          <tbody>
            {veri?.map((k) => (
              <tr key={k.id} className={k.aktif ? '' : 'pasif'}>
                <td>{k.ad}</td>
                <td>{k.kullanici_adi}</td>
                <td>
                  {MUHASEBE_ROL_ADLARI[k.rol]}
                  {!k.aktif && ' (pasif)'}
                </td>
                <td>
                  <button className="dugme kucuk" onClick={() => setForm(k)}>
                    Düzenle
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Durum>
      {form && (
        <Modal baslik={form.id ? 'Kullanıcıyı düzenle' : 'Yeni kullanıcı'} kapat={() => setForm(null)}>
          <form onSubmit={gonder} className="form-izgara">
            <label>
              Ad
              <input value={form.ad ?? ''} onChange={(e) => setForm({ ...form, ad: e.target.value })} required />
            </label>
            <label>
              Kullanıcı adı
              <input value={form.kullanici_adi ?? ''} disabled={!!form.id} onChange={(e) => setForm({ ...form, kullanici_adi: e.target.value })} required />
            </label>
            <label>
              Rol
              <select value={form.rol} onChange={(e) => setForm({ ...form, rol: e.target.value as MuhasebeRolu })}>
                {Object.entries(MUHASEBE_ROL_ADLARI).map(([k, a]) => (
                  <option key={k} value={k}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {form.id ? 'Yeni şifre (boş bırakılabilir)' : 'Şifre (en az 8 karakter)'}
              <input type="password" value={form.sifre ?? ''} onChange={(e) => setForm({ ...form, sifre: e.target.value })} required={!form.id} autoComplete="new-password" />
            </label>
            {form.id && (
              <label className="onay-kutusu genis-2">
                <input type="checkbox" checked={form.aktif ?? true} onChange={(e) => setForm({ ...form, aktif: e.target.checked })} /> Aktif
              </label>
            )}
            <div className="eylemler genis-2">
              <button type="button" className="dugme" onClick={() => setForm(null)}>
                Vazgeç
              </button>
              <button className="dugme ana" disabled={mesgul}>
                Kaydet
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}

function ClaudeAyarlari({ duzenlenebilir }: { duzenlenebilir: boolean }) {
  const ayar = useVeri<MuhasebeAyarlari>('/ayarlar');
  const durum = useVeri<AjanDurumu>('/ajan/durum');
  const [acik, setAcik] = useState(true);
  const [butce, setButce] = useState('30');
  const { mesgul, calistir } = useIslem();
  useEffect(() => {
    if (ayar.veri) {
      setAcik(ayar.veri.ajanlar_acik);
      setButce(String(ayar.veri.ajan_aylik_butce_usd));
    }
  }, [ayar.veri]);

  const gonder = async (e: FormEvent) => {
    e.preventDefault();
    const r = await calistir(
      () => api.patch('/ayarlar', { ajanlar_acik: acik, ajan_aylik_butce_usd: Number(butce.replace(',', '.')) }),
      'Claude ayarları kaydedildi',
    );
    if (r) durum.yenile();
  };

  const d = durum.veri;
  return (
    <section className="bolum">
      <h2>Claude ajanları</h2>
      {d && (
        <p>
          {d.anahtar_tanimli ? (
            <span className="isaret normal">Bağlı</span>
          ) : (
            <span className="isaret dikkat">API anahtarı tanımlı değil</span>
          )}{' '}
          Model: {d.model} · Bu ay harcanan: {usd(d.bu_ay_harcama_usd)} / {usd(d.aylik_butce_usd)}
        </p>
      )}
      {d && !d.anahtar_tanimli && (
        <div className="kutu dikkat">
          <strong>Claude'u bağlamak için (sunucu bilgisayarda, bir kez):</strong>
          <ol>
            <li>Programın klasöründeki <code>.env</code> dosyasını Not Defteri ile açın.</li>
            <li>
              En alta <code>ANTHROPIC_API_KEY=</code> yazıp eşittirin hemen arkasına Anthropic Console'dan aldığınız anahtarı yapıştırın, kaydedin.
            </li>
            <li>Muhasebe programını kapatıp yeniden açın. Bu bölümde “Bağlı” yazar.</li>
          </ol>
          <p>Anahtarı kimseyle paylaşmayın, sohbete veya e-postaya yapıştırmayın; yalnızca bu dosyada durmalı.</p>
        </div>
      )}
      <form onSubmit={gonder} className="form-izgara">
        <label className="onay-kutusu genis-2">
          <input type="checkbox" checked={acik} disabled={!duzenlenebilir} onChange={(e) => setAcik(e.target.checked)} />
          Claude ajanları açık
        </label>
        <label>
          Aylık harcama sınırı (ABD doları)
          <input inputMode="decimal" value={butce} disabled={!duzenlenebilir} onChange={(e) => setButce(e.target.value)} />
        </label>
        <p className="soluk kucuk-yazi">
          Sınır dolunca ay sonuna kadar yeni Claude işi başlamaz. Bir fatura okuma yaklaşık 5-15 sent, bir kasa denetimi 10-30 sent tutar; gerçek tutarlar Claude ekranındaki günlükte görünür.
        </p>
        {duzenlenebilir && (
          <div className="eylemler genis-2">
            <button className="dugme ana" disabled={mesgul}>
              Kaydet
            </button>
          </div>
        )}
      </form>
    </section>
  );
}

function KurulumBilgisi() {
  return (
    <section className="bolum">
      <h2>Kurulum bilgisi</h2>
      <p className="soluk">
        Muhasebe, POS ile aynı bilgisayarda ayrı bir programdır ve POS verisini yalnızca okur. Şifrenizi yönetici değiştirebilir.
      </p>
    </section>
  );
}

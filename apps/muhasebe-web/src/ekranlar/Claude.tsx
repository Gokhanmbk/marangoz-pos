import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { AjanCalismasi, AjanDurumu, Belge } from '@marangoz/shared';
import { api, base64Oku, dosyaAc, trZaman, usd } from '../api';
import { Durum, Modal, useBildirim, useIslem, useVeri, useYetki } from '../ortak';
import { FisDetay } from './Fisler';

export const AJAN_ADI: Record<string, string> = { belge: 'Belge okuma', denetim: 'Kasa denetimi', danisman: 'Sohbet' };

interface AjanSonucu {
  calisma_id: string;
  durum: 'tamamlandi' | 'hata';
  metin: string | null;
  hata: string | null;
  olusan_fisler: string[];
  maliyet_usd: number;
}

export function Claude({ sekme }: { sekme: string }) {
  const durum = useVeri<AjanDurumu>('/ajan/durum');
  const [fis, setFis] = useState<string | null>(null);
  const [sayac, setSayac] = useState(0);
  const tazele = () => {
    durum.yenile();
    setSayac((s) => s + 1);
  };

  return (
    <>
      <header className="baslik">
        <h1>Claude</h1>
        {durum.veri && (
          <span className="soluk">
            Bu ay: {usd(durum.veri.bu_ay_harcama_usd)} / {usd(durum.veri.aylik_butce_usd)}
          </span>
        )}
      </header>
      <AjanUyarisi d={durum.veri} />
      <p className="soluk">
        Claude kayıt hazırlar, kesinleştiren sizsiniz: hazırladığı her fiş “Onay bekleyenler”e düşer. Onaylama, e-Fatura gönderme, beyanname ve ödeme
        Claude'a kapalıdır.
      </p>
      <div className="sekmeler">
        {[
          ['belge', 'Belge okut'],
          ['sohbet', 'Claude’a sor'],
          ['gunluk', 'Çalışma günlüğü'],
        ].map(([k, ad]) => (
          <a key={k} href={`#/claude?sekme=${k}`} className={sekme === k ? 'secili' : ''}>
            {ad}
          </a>
        ))}
      </div>
      {sekme === 'belge' && <BelgeOkut fisAc={setFis} bitti={tazele} />}
      {sekme === 'sohbet' && <Sohbet bitti={tazele} />}
      {sekme === 'gunluk' && <Gunluk sayac={sayac} fisAc={setFis} />}
      {fis && <FisDetay id={fis} kapat={() => setFis(null)} degisti={() => {}} ac={setFis} />}
    </>
  );
}

export function AjanUyarisi({ d }: { d: AjanDurumu | null }) {
  if (!d) return null;
  if (!d.anahtar_tanimli)
    return (
      <div className="kutu dikkat">
        <strong>Claude henüz bağlı değil.</strong>
        <p>Sunucu bilgisayardaki .env dosyasına ANTHROPIC_API_KEY satırı eklenip program yeniden başlatılınca açılır (Ayarlar → Claude ajanları).</p>
      </div>
    );
  if (!d.acik) return <div className="kutu dikkat">Claude ajanları Ayarlar ekranından kapatılmış.</div>;
  if (d.bu_ay_harcama_usd >= d.aylik_butce_usd) return <div className="kutu dikkat">Bu ayın Claude bütçesi doldu. Ayarlar ekranından artırabilirsiniz.</div>;
  return null;
}

function Calisiyor({ metin }: { metin: string }) {
  return (
    <div className="claude-calisiyor">
      <span className="donen" /> {metin}
    </div>
  );
}

function SonucKutusu({ s, fisAc }: { s: AjanSonucu; fisAc?: (id: string) => void }) {
  return (
    <div className={`kutu ${s.durum === 'hata' ? 'hata' : 'bilgi'}`}>
      {s.hata ? <p>{s.hata}</p> : <p className="claude-metin">{s.metin}</p>}
      {s.olusan_fisler.map((id) => (
        <button key={id} className="dugme kucuk" onClick={() => fisAc?.(id)}>
          Hazırlanan fişi incele ve onayla
        </button>
      ))}
      <div className="soluk kucuk-yazi">Maliyet: {usd(s.maliyet_usd)}</div>
    </div>
  );
}

// Belge okuma ------------------------------------------------------------------------------

interface Kuyruk {
  ad: string;
  durum: 'yukleniyor' | 'okunuyor' | 'bitti';
  sonuc?: AjanSonucu;
  hata?: string;
}

function BelgeOkut({ fisAc, bitti }: { fisAc: (id: string) => void; bitti: () => void }) {
  const yazabilir = useYetki('defter.yaz');
  const [kuyruk, setKuyruk] = useState<Kuyruk[]>([]);
  const [not, setNot] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const girdi = useRef<HTMLInputElement>(null);

  const guncelle = (i: number, k: Partial<Kuyruk>) => setKuyruk((q) => q.map((x, j) => (j === i ? { ...x, ...k } : x)));

  const isle = async (dosyalar: File[]) => {
    if (!dosyalar.length) return;
    setMesgul(true);
    const bas = kuyruk.length;
    setKuyruk((q) => [...q, ...dosyalar.map((f) => ({ ad: f.name, durum: 'yukleniyor' as const }))]);
    // Sırayla: aynı faturanın iki kopyası aynı anda iki fiş olmasın
    for (const [n, f] of dosyalar.entries()) {
      const i = bas + n;
      try {
        if (f.size > 10 * 1024 * 1024) throw new Error('Dosya 10 MB’tan büyük');
        const mime = f.type || (/\.xml$/i.test(f.name) ? 'application/xml' : '');
        const b = await api.post<Belge>('/belgeler', { ad: f.name, mime, veri_base64: await base64Oku(f) });
        guncelle(i, { durum: 'okunuyor' });
        const s = await api.post<AjanSonucu>(`/ajan/belge/${b.id}`, { not: not || null });
        guncelle(i, { durum: 'bitti', sonuc: s });
      } catch (e: any) {
        guncelle(i, { durum: 'bitti', hata: e.message });
      }
    }
    setMesgul(false);
    bitti();
  };

  if (!yazabilir) return <div className="bos-durum">Belge okutmak için kayıt yetkisi gerekir.</div>;
  return (
    <section className="bolum">
      <h2>Fatura veya fiş okut</h2>
      <p className="soluk">
        Alış faturası, gider fişi veya dekontun fotoğrafını, PDF’ini ya da e-Fatura XML dosyasını seçin. Claude belgeyi okur, mükerrer kayıt olup
        olmadığına bakar, uygun hesapları seçer ve onayınıza bir taslak fiş bırakır.
      </p>
      <div
        className="birak-alani"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!mesgul) isle([...e.dataTransfer.files]);
        }}
        onClick={() => !mesgul && girdi.current?.click()}
      >
        <strong>Dosyaları buraya bırakın veya tıklayıp seçin</strong>
        <span className="soluk">JPG, PNG, PDF, XML · en fazla 10 MB · birden çok dosya seçilebilir</span>
        <input
          ref={girdi}
          type="file"
          hidden
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,.xml,text/xml,application/xml"
          onChange={(e) => {
            isle([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </div>
      <label className="tam-genis">
        Claude’a not (isteğe bağlı)
        <input value={not} onChange={(e) => setNot(e.target.value)} placeholder="Ör. Bu fatura nakit ödendi" />
      </label>
      {kuyruk
        .map((k, i) => (
          <div key={i} className="kuyruk-satiri">
            <strong>{k.ad}</strong>
            {k.durum === 'yukleniyor' && <Calisiyor metin="Yükleniyor…" />}
            {k.durum === 'okunuyor' && <Calisiyor metin="Claude okuyor, bu bir iki dakika sürebilir…" />}
            {k.hata && <div className="kutu hata">{k.hata}</div>}
            {k.sonuc && <SonucKutusu s={k.sonuc} fisAc={fisAc} />}
          </div>
        ))
        .reverse()}
    </section>
  );
}

// Sohbet -----------------------------------------------------------------------------------

const ORNEK_SORULAR = ['Bu ay ne kadar kâr ettik?', 'En büyük 5 gider kalemimiz ne?', 'Bu ayın KDV durumu ne?', 'Son bir haftada kasa farkı olan günler hangileri?'];

function Sohbet({ bitti }: { bitti: () => void }) {
  const [sohbetId, setSohbetId] = useState<string | null>(null);
  const [mesajlar, setMesajlar] = useState<Array<{ rol: 'kullanici' | 'claude' | 'hata'; metin: string }>>([]);
  const [soru, setSoru] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const gecmis = useVeri<AjanCalismasi[]>(`/ajan/calismalar?ajan=danisman&limit=20&_=${sohbetId}`);
  const son = useRef<HTMLDivElement>(null);

  useEffect(() => {
    son.current?.scrollIntoView({ block: 'end' });
  }, [mesajlar, mesgul]);

  const sor = async (metin: string) => {
    if (!metin.trim() || mesgul) return;
    setSoru('');
    setMesajlar((m) => [...m, { rol: 'kullanici', metin }]);
    setMesgul(true);
    try {
      const s = await api.post<AjanSonucu>('/ajan/sohbet', { soru: metin, sohbet_id: sohbetId });
      setSohbetId(s.calisma_id);
      setMesajlar((m) => [...m, s.hata ? { rol: 'hata', metin: s.hata } : { rol: 'claude', metin: s.metin ?? '' }]);
    } catch (e: any) {
      setMesajlar((m) => [...m, { rol: 'hata', metin: e.message }]);
    }
    setMesgul(false);
    bitti();
  };

  const ac = async (id: string) => {
    const c = await api.get<AjanCalismasi>(`/ajan/calismalar/${id}`);
    setSohbetId(id);
    setMesajlar(c.sohbet ?? []);
  };

  const gonder = (e: FormEvent) => {
    e.preventDefault();
    sor(soru);
  };

  return (
    <div className="sohbet-duzen">
      <section className="bolum sohbet">
        <div className="sohbet-mesajlar">
          {mesajlar.length === 0 && (
            <div className="soluk">
              <p>Kayıtlarınızla ilgili istediğinizi sorun. Claude rakamları defterden okuyarak yanıtlar; raporlar yalnızca onaylı fişleri içerir.</p>
              <div className="ornekler">
                {ORNEK_SORULAR.map((s) => (
                  <button key={s} className="fis-cipi" onClick={() => sor(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {mesajlar.map((m, i) => (
            <div key={i} className={`balon ${m.rol}`}>
              {m.metin}
            </div>
          ))}
          {mesgul && <Calisiyor metin="Claude kayıtlara bakıyor…" />}
          <div ref={son} />
        </div>
        <form className="sohbet-girdi" onSubmit={gonder}>
          <input value={soru} onChange={(e) => setSoru(e.target.value)} placeholder="Sorunuzu yazın…" disabled={mesgul} />
          <button className="dugme ana" disabled={mesgul || !soru.trim()}>
            Gönder
          </button>
        </form>
      </section>
      <aside className="bolum sohbet-gecmisi">
        <button
          className="dugme tam"
          onClick={() => {
            setSohbetId(null);
            setMesajlar([]);
          }}
        >
          + Yeni sohbet
        </button>
        <ul>
          {gecmis.veri?.map((c) => (
            <li key={c.id}>
              <button className={`baglanti ${c.id === sohbetId ? 'secili' : ''}`} onClick={() => ac(c.id)}>
                {c.baslik}
              </button>
              <div className="soluk kucuk-yazi">
                {trZaman(c.updated_at)} · {c.baslatan_adi}
              </div>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

// Günlük -----------------------------------------------------------------------------------

function Gunluk({ sayac, fisAc }: { sayac: number; fisAc: (id: string) => void }) {
  const { veri, hata, yukleniyor } = useVeri<AjanCalismasi[]>(`/ajan/calismalar?limit=100&_=${sayac}`);
  const [acik, setAcik] = useState<string | null>(null);
  return (
    <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
      {veri?.length === 0 && <div className="bos-durum">Claude henüz çalışmadı.</div>}
      {!!veri?.length && (
        <table className="tablo tiklanir">
          <thead>
            <tr>
              <th>Zaman</th>
              <th>İş</th>
              <th>Konu</th>
              <th>Başlatan</th>
              <th>Sonuç</th>
              <th className="sag">Maliyet</th>
            </tr>
          </thead>
          <tbody>
            {veri.map((c) => (
              <tr key={c.id} onClick={() => setAcik(c.id)}>
                <td>{trZaman(c.created_at)}</td>
                <td>{AJAN_ADI[c.ajan]}</td>
                <td>{c.baslik}</td>
                <td>{c.baslatan_adi}</td>
                <td>
                  {c.durum === 'calisiyor' ? 'Çalışıyor…' : c.durum === 'hata' ? <span className="isaret hata">Hata</span> : 'Tamamlandı'}
                  {c.olusan_fisler.length > 0 && <span className="soluk"> · {c.olusan_fisler.length} taslak fiş</span>}
                </td>
                <td className="sag">{usd(c.maliyet_usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {acik && <CalismaDetay id={acik} kapat={() => setAcik(null)} fisAc={fisAc} />}
    </Durum>
  );
}

export function CalismaDetay({ id, kapat, fisAc }: { id: string; kapat: () => void; fisAc?: (id: string) => void }) {
  const { veri: c, hata } = useVeri<AjanCalismasi>(`/ajan/calismalar/${id}`);
  const { calistir } = useIslem();
  const bildir = useBildirim();
  return (
    <Modal baslik={c ? (c.baslik === AJAN_ADI[c.ajan] ? c.baslik : `${AJAN_ADI[c.ajan]}: ${c.baslik}`) : 'Claude çalışması'} kapat={kapat} genis>
      <Durum hata={hata} yukleniyor={!c}>
        {c && (
          <>
            <div className="soluk">
              {trZaman(c.created_at)} · {c.baslatan_adi} · {c.model} · {usd(c.maliyet_usd)} ({c.giris_token.toLocaleString('tr-TR')} giriş /{' '}
              {c.cikis_token.toLocaleString('tr-TR')} çıkış token)
            </div>
            {c.belge_id && (
              <button className="baglanti" onClick={() => calistir(() => dosyaAc(`/belgeler/${c.belge_id}/icerik`))}>
                Belgeyi aç: {c.belge_adi}
              </button>
            )}
            {c.sohbet ? (
              <div className="sohbet-mesajlar">
                {c.sohbet.map((m, i) => (
                  <div key={i} className={`balon ${m.rol}`}>
                    {m.metin}
                  </div>
                ))}
              </div>
            ) : (
              <div className={`kutu ${c.hata ? 'hata' : 'bilgi'}`}>
                <p className="claude-metin">{c.hata ?? c.sonuc_metni ?? 'Çalışıyor…'}</p>
              </div>
            )}
            {c.hata && c.sohbet && <div className="kutu hata">{c.hata}</div>}
            {c.olusan_fisler.map((f) => (
              <button
                key={f}
                className="dugme kucuk"
                onClick={() => {
                  if (fisAc) fisAc(f);
                  else bildir('Fişi Yevmiye fişleri ekranından açabilirsiniz');
                }}
              >
                Hazırlanan fişi aç
              </button>
            ))}
            {c.arac_cagrilari.length > 0 && (
              <details className="gecmis">
                <summary>Claude'un baktığı yerler ({c.arac_cagrilari.length})</summary>
                <ul>
                  {c.arac_cagrilari.map((a, i) => (
                    <li key={i}>
                      <code>{a.ad}</code> {a.hata && <span className="isaret hata">{a.ozet}</span>}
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

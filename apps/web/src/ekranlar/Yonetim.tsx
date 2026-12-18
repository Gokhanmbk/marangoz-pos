import { useEffect, useRef, useState } from 'react';
import { ROL_ADLARI, ROLLER, kurusaCevir, tl, type BolgeOzeti, type Menu, type OkcCihazi, type Rol } from '@marangoz/shared';
import { api } from '../api';
import { useIslem } from '../bilesenler/Islem';
import { Modal } from '../bilesenler/Modal';
import { useKaynak } from '../kancalar';

type Sekme = 'urunler' | 'masalar' | 'personel' | 'istasyonlar' | 'okc';

export function Yonetim() {
  const [sekme, setSekme] = useState<Sekme>('urunler');
  const sekmeler: [Sekme, string][] = [
    ['urunler', 'Ürünler ve fiyatlar'],
    ['masalar', 'Masa planı'],
    ['personel', 'Personel'],
    ['istasyonlar', 'Yazıcılar'],
    ['okc', 'Yazar kasa POS'],
  ];
  return (
    <div className="yonetim">
      <div className="bolge-sekmeleri">
        {sekmeler.map(([k, v]) => (
          <button key={k} className={`sekme-hap ${sekme === k ? 'aktif' : ''}`} onClick={() => setSekme(k)}>
            {v}
          </button>
        ))}
      </div>
      {sekme === 'urunler' && <Urunler />}
      {sekme === 'masalar' && <MasaPlaniDuzenle />}
      {sekme === 'personel' && <PersonelYonetimi />}
      {sekme === 'istasyonlar' && <Istasyonlar />}
      {sekme === 'okc' && <YazarKasalar />}
    </div>
  );
}

interface YonetimUrunu {
  id: string;
  kategori_id: string;
  ad: string;
  fiyat: number;
  kdv_orani: number;
  istasyon_id: string | null;
  aktif: boolean;
  sira: number;
  secenek_grubu_idleri: string[];
}

function Urunler() {
  const islem = useIslem();
  const { veri: urunler, yukle } = useKaynak<YonetimUrunu[]>('/yonetim/urunler', (o) => o.tip === 'menu');
  const { veri: menu } = useKaynak<Menu>('/menu', (o) => o.tip === 'menu');
  const { veri: istasyonlar } = useKaynak<{ id: string; ad: string }[]>('/istasyonlar');
  const [duzenlenen, setDuzenlenen] = useState<Partial<YonetimUrunu> | null>(null);

  if (!urunler || !menu || !istasyonlar) return <div className="ortala">Yükleniyor…</div>;

  const kaydet = async (u: Partial<YonetimUrunu>) => {
    const govde = {
      kategori_id: u.kategori_id,
      ad: u.ad,
      fiyat: u.fiyat,
      kdv_orani: u.kdv_orani,
      istasyon_id: u.istasyon_id ?? null,
      aktif: u.aktif ?? true,
      sira: u.sira ?? 0,
      secenek_grubu_idleri: u.secenek_grubu_idleri ?? [],
    };
    const r = await islem(() => (u.id ? api.patch(`/yonetim/urunler/${u.id}`, govde) : api.post('/yonetim/urunler', govde)), 'Kaydedildi');
    if (r) {
      setDuzenlenen(null);
      yukle();
    }
  };

  return (
    <div>
      <div className="satir-dugmeler">
        <button
          className="dugme ana"
          onClick={() => setDuzenlenen({ kategori_id: menu.kategoriler[0]?.id, kdv_orani: 10, aktif: true, sira: 0, secenek_grubu_idleri: [] })}
        >
          + Yeni ürün
        </button>
      </div>
      {menu.kategoriler.map((k) => (
        <section key={k.id} className="yonetim-bolum">
          <h3 style={{ borderColor: k.renk }}>{k.ad}</h3>
          <table className="tablo">
            <thead>
              <tr>
                <th>Ürün</th>
                <th>İstasyon</th>
                <th className="sag">KDV</th>
                <th className="sag">Fiyat</th>
                <th>Durum</th>
              </tr>
            </thead>
            <tbody>
              {urunler
                .filter((u) => u.kategori_id === k.id)
                .map((u) => (
                  <tr key={u.id} className="tiklanir" onClick={() => setDuzenlenen(u)}>
                    <td>{u.ad}</td>
                    <td>{istasyonlar.find((i) => i.id === u.istasyon_id)?.ad ?? 'Doğrudan servis'}</td>
                    <td className="sag">%{u.kdv_orani}</td>
                    <td className="sag">{tl(u.fiyat)}</td>
                    <td>{u.aktif ? 'Satışta' : <span className="etiket gri">Pasif</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      ))}
      {duzenlenen && (
        <UrunFormu urun={duzenlenen} menu={menu} istasyonlar={istasyonlar} kapat={() => setDuzenlenen(null)} kaydet={kaydet} />
      )}
    </div>
  );
}

function UrunFormu(p: {
  urun: Partial<YonetimUrunu>;
  menu: Menu;
  istasyonlar: { id: string; ad: string }[];
  kapat: () => void;
  kaydet: (u: Partial<YonetimUrunu>) => void;
}) {
  const [u, setU] = useState(p.urun);
  const [fiyat, setFiyat] = useState(p.urun.fiyat != null ? (p.urun.fiyat / 100).toFixed(2).replace('.', ',') : '');
  const f = kurusaCevir(fiyat);
  return (
    <Modal
      baslik={u.id ? u.ad ?? 'Ürün' : 'Yeni ürün'}
      kapat={p.kapat}
      alt={
        <button className="dugme ana" disabled={!u.ad?.trim() || f == null} onClick={() => p.kaydet({ ...u, ad: u.ad!.trim(), fiyat: f! })}>
          Kaydet
        </button>
      }
    >
      <label className="alan">
        <span>Ürün adı</span>
        <input value={u.ad ?? ''} maxLength={100} onChange={(e) => setU({ ...u, ad: e.target.value })} />
      </label>
      <div className="iki-sutun">
        <label className="alan">
          <span>Fiyat (KDV dahil, ₺)</span>
          <input inputMode="decimal" value={fiyat} onChange={(e) => setFiyat(e.target.value)} />
        </label>
        <label className="alan">
          <span>KDV oranı</span>
          <select value={u.kdv_orani} onChange={(e) => setU({ ...u, kdv_orani: Number(e.target.value) })}>
            {[0, 1, 10, 20].map((k) => (
              <option key={k} value={k}>
                %{k}
              </option>
            ))}
          </select>
        </label>
        <label className="alan">
          <span>Kategori</span>
          <select value={u.kategori_id} onChange={(e) => setU({ ...u, kategori_id: e.target.value })}>
            {p.menu.kategoriler.map((k) => (
              <option key={k.id} value={k.id}>
                {k.ad}
              </option>
            ))}
          </select>
        </label>
        <label className="alan">
          <span>Hazırlandığı yer</span>
          <select value={u.istasyon_id ?? ''} onChange={(e) => setU({ ...u, istasyon_id: e.target.value || null })}>
            <option value="">Doğrudan servis (fiş basılmaz)</option>
            {p.istasyonlar.map((i) => (
              <option key={i.id} value={i.id}>
                {i.ad}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="aciklama">Seçenek grupları</p>
      <div className="secenek-dugmeler">
        {p.menu.secenek_gruplari.map((g) => {
          const var_ = u.secenek_grubu_idleri?.includes(g.id);
          return (
            <button
              key={g.id}
              className={`secenek ${var_ ? 'secili' : ''}`}
              onClick={() =>
                setU({
                  ...u,
                  secenek_grubu_idleri: var_
                    ? u.secenek_grubu_idleri!.filter((x) => x !== g.id)
                    : [...(u.secenek_grubu_idleri ?? []), g.id],
                })
              }
            >
              {g.ad}
            </button>
          );
        })}
      </div>
      <label className="onay-kutusu">
        <input type="checkbox" checked={u.aktif ?? true} onChange={(e) => setU({ ...u, aktif: e.target.checked })} />
        Satışta
      </label>
      <p className="kucuk-metin">Fiyat değişikliği açık hesaplardaki ürünleri etkilemez; her değişiklik kayıt altına alınır.</p>
    </Modal>
  );
}

/** Sürükle-bırak masa yerleşimi. Konumlar bırakınca kaydedilir. */
function MasaPlaniDuzenle() {
  const islem = useIslem();
  const { veri, yukle } = useKaynak<{ bolgeler: BolgeOzeti[] }>('/salon', (o) => o.tip === 'salon');
  const [bolgeId, setBolgeId] = useState<string | null>(null);
  const [konumlar, setKonumlar] = useState<Record<string, { x: number; y: number }>>({});
  const [secili, setSecili] = useState<string | null>(null);
  const [topluAcik, setTopluAcik] = useState(false);
  const surukle = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const planRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (veri && !bolgeId) setBolgeId(veri.bolgeler[0]?.id ?? null);
  }, [veri, bolgeId]);

  if (!veri) return <div className="ortala">Yükleniyor…</div>;
  const bolge = veri.bolgeler.find((b) => b.id === bolgeId) ?? veri.bolgeler[0];
  if (!bolge) return null;
  const konum = (m: BolgeOzeti['masalar'][number]) => konumlar[m.id] ?? { x: m.x, y: m.y };
  const IZGARA = 10;
  // Plan, masaların kapladığı alandan biraz büyük olur; masa kenara sürüklendikçe genişler
  const genislik = Math.max(1000, ...bolge.masalar.map((m) => konum(m).x + m.genislik + 200));
  const yukseklik = Math.max(700, ...bolge.masalar.map((m) => konum(m).y + m.yukseklik + 200));

  const basla = (e: React.PointerEvent, m: BolgeOzeti['masalar'][number]) => {
    const k = konum(m);
    const r = planRef.current!.getBoundingClientRect();
    surukle.current = { id: m.id, dx: e.clientX - r.left - k.x, dy: e.clientY - r.top - k.y };
    setSecili(m.id);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const tasi = (e: React.PointerEvent) => {
    const s = surukle.current;
    if (!s) return;
    const r = planRef.current!.getBoundingClientRect();
    const x = Math.max(0, Math.round((e.clientX - r.left - s.dx) / IZGARA) * IZGARA);
    const y = Math.max(0, Math.round((e.clientY - r.top - s.dy) / IZGARA) * IZGARA);
    setKonumlar((k) => ({ ...k, [s.id]: { x, y } }));
  };
  const birak = async () => {
    const s = surukle.current;
    surukle.current = null;
    if (!s || !konumlar[s.id]) return;
    await islem(() => api.patch(`/yonetim/masalar/${s.id}`, konumlar[s.id]));
  };

  const masaEkle = async () => {
    const ad = prompt('Masa adı (ör. B17)');
    if (!ad?.trim()) return;
    const r = await islem(
      () =>
        api.post('/yonetim/masalar', {
          bolge_id: bolge.id,
          ad: ad.trim(),
          kapasite: 4,
          x: 20,
          y: yukseklik - 140,
          genislik: 120,
          yukseklik: 100,
          sekil: 'kare',
        }),
      'Masa eklendi',
    );
    if (r) yukle();
  };

  const bolgeEkle = async () => {
    const ad = prompt('Yeni bölge adı (ör. Teras, Çardak, Havuz Başı)');
    if (!ad?.trim()) return;
    const r = await islem<{ id: string }>(() => api.post('/yonetim/bolgeler', { ad: ad.trim(), sira: veri.bolgeler.length }), 'Bölge eklendi');
    if (r) {
      setBolgeId(r.id);
      yukle();
    }
  };

  const bolgeAdlandir = async () => {
    const ad = prompt('Bölgenin yeni adı', bolge.ad);
    if (!ad?.trim() || ad.trim() === bolge.ad) return;
    if (await islem(() => api.patch(`/yonetim/bolgeler/${bolge.id}`, { ad: ad.trim() }), 'Kaydedildi')) yukle();
  };

  const bolgeSil = async () => {
    if (!confirm(`"${bolge.ad}" bölgesi silinsin mi?`)) return;
    if (await islem(() => api.delete(`/yonetim/bolgeler/${bolge.id}`), 'Bölge silindi')) {
      setBolgeId(null);
      yukle();
    }
  };

  const seciliMasa = bolge.masalar.find((m) => m.id === secili);
  const masaGuncelle = async (v: Record<string, unknown>) => {
    if (await islem(() => api.patch(`/yonetim/masalar/${secili}`, v))) yukle();
  };
  const masaSil = async () => {
    if (!seciliMasa || !confirm(`${seciliMasa.ad} silinsin mi?`)) return;
    if (await islem(() => api.delete(`/yonetim/masalar/${secili}`), 'Masa silindi')) {
      setSecili(null);
      yukle();
    }
  };

  return (
    <div>
      <div className="satir-dugmeler">
        {veri.bolgeler.map((b) => (
          <button key={b.id} className={`sekme-hap ${b.id === bolge.id ? 'aktif' : ''}`} onClick={() => setBolgeId(b.id)}>
            {b.ad}
          </button>
        ))}
        <button className="dugme" onClick={bolgeEkle}>
          + Bölge
        </button>
      </div>
      <div className="satir-dugmeler">
        <strong>
          {bolge.ad} · {bolge.masalar.length} masa
        </strong>
        <button className="dugme ana" onClick={() => setTopluAcik(true)}>
          + Toplu masa ekle
        </button>
        <button className="dugme" onClick={masaEkle}>
          + Tek masa
        </button>
        <button className="dugme" onClick={bolgeAdlandir}>
          Bölgeyi yeniden adlandır
        </button>
        <button className="dugme kirmizi" disabled={bolge.masalar.length > 0} onClick={bolgeSil} title="Yalnızca boş bölge silinebilir">
          Bölgeyi sil
        </button>
      </div>
      <p className="kucuk-metin">
        Toplam {veri.bolgeler.reduce((t, b) => t + b.masalar.length, 0)} masa. Masaları sürükleyerek yerleştirin; bıraktığınızda kaydedilir.
      </p>
      {topluAcik && (
        <TopluMasaModal
          bolge={bolge}
          kapat={() => setTopluAcik(false)}
          tamam={() => {
            setTopluAcik(false);
            yukle();
          }}
        />
      )}
      {seciliMasa && (
        <div className="masa-ayar">
          <strong>{seciliMasa.ad}</strong>
          <label>
            Kapasite{' '}
            <input type="number" min={1} max={50} defaultValue={seciliMasa.kapasite} onBlur={(e) => masaGuncelle({ kapasite: Number(e.target.value) })} />
          </label>
          <button className="dugme kucuk" onClick={() => masaGuncelle({ sekil: seciliMasa.sekil === 'kare' ? 'yuvarlak' : 'kare' })}>
            {seciliMasa.sekil === 'kare' ? 'Yuvarlak yap' : 'Kare yap'}
          </button>
          <button className="dugme kucuk" onClick={() => masaGuncelle({ genislik: seciliMasa.genislik === 120 ? 200 : 120 })}>
            {seciliMasa.genislik === 120 ? 'Uzun masa' : 'Normal masa'}
          </button>
          <button className="dugme kucuk kirmizi" onClick={masaSil}>
            Sil
          </button>
        </div>
      )}
      <div className="plan-kap duzenle">
        <div ref={planRef} className="plan" style={{ width: genislik, height: yukseklik }} onPointerMove={tasi} onPointerUp={birak}>
          {bolge.masalar.map((m) => {
            const k = konum(m);
            return (
              <div
                key={m.id}
                className={`masa bos ${m.sekil} ${secili === m.id ? 'secili' : ''}`}
                style={{ left: k.x, top: k.y, width: m.genislik, height: m.yukseklik, touchAction: 'none' }}
                onPointerDown={(e) => basla(e, m)}
              >
                <span className="masa-ad">{m.ad}</span>
                <span className="masa-alt">{m.kapasite} kişilik</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function TopluMasaModal(p: { bolge: BolgeOzeti; kapat: () => void; tamam: () => void }) {
  const islem = useIslem();
  // Bölgedeki masa adlarından önek ve sıradaki numarayı tahmin et (ör. B16 varsa B17'den başla)
  const mevcut = p.bolge.masalar.map((m) => /^(.*?)(\d+)$/.exec(m.ad)).filter(Boolean) as RegExpExecArray[];
  const tahminOnek = mevcut[0]?.[1] ?? p.bolge.ad.slice(0, 1).toLocaleUpperCase('tr');
  const tahminNo = mevcut.filter((x) => x[1] === tahminOnek).reduce((e, x) => Math.max(e, Number(x[2])), 0) + 1;
  const [onek, setOnek] = useState(tahminOnek);
  const [baslangic, setBaslangic] = useState(String(tahminNo));
  const [adet, setAdet] = useState('10');
  const [kapasite, setKapasite] = useState('4');
  const [sekil, setSekil] = useState<'kare' | 'yuvarlak'>('kare');
  const b = Number(baslangic);
  const a = Number(adet);
  const gecerli = Number.isInteger(b) && b >= 0 && Number.isInteger(a) && a >= 1 && a <= 200 && Number(kapasite) >= 1;

  return (
    <Modal
      baslik={`${p.bolge.ad}: toplu masa ekle`}
      kapat={p.kapat}
      alt={
        <button
          className="dugme ana"
          disabled={!gecerli}
          onClick={async () => {
            const r = await islem(
              () =>
                api.post('/yonetim/masalar/toplu', {
                  bolge_id: p.bolge.id,
                  onek,
                  baslangic: b,
                  adet: a,
                  kapasite: Number(kapasite),
                  sekil,
                }),
              `${a} masa eklendi`,
            );
            if (r) p.tamam();
          }}
        >
          {a} masa ekle
        </button>
      }
    >
      <div className="iki-sutun">
        <label className="alan">
          <span>Masa adı öneki</span>
          <input value={onek} maxLength={10} onChange={(e) => setOnek(e.target.value)} placeholder="ör. B, S, T" />
        </label>
        <label className="alan">
          <span>İlk numara</span>
          <input inputMode="numeric" value={baslangic} onChange={(e) => setBaslangic(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="alan">
          <span>Kaç masa (en çok 200)</span>
          <input inputMode="numeric" value={adet} onChange={(e) => setAdet(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="alan">
          <span>Kişi kapasitesi</span>
          <input inputMode="numeric" value={kapasite} onChange={(e) => setKapasite(e.target.value.replace(/\D/g, ''))} />
        </label>
      </div>
      <div className="secenek-dugmeler">
        <button className={`secenek ${sekil === 'kare' ? 'secili' : ''}`} onClick={() => setSekil('kare')}>
          Kare
        </button>
        <button className={`secenek ${sekil === 'yuvarlak' ? 'secili' : ''}`} onClick={() => setSekil('yuvarlak')}>
          Yuvarlak
        </button>
      </div>
      {gecerli && (
        <p className="aciklama">
          Eklenecek: <strong>{onek}{b}</strong> … <strong>{onek}{b + a - 1}</strong>. Masalar planın altına sıralanır, sonra sürükleyerek yerleştirebilirsiniz.
        </p>
      )}
    </Modal>
  );
}

function PersonelYonetimi() {
  const islem = useIslem();
  const { veri, yukle } = useKaynak<{ id: string; ad: string; rol: Rol; aktif: boolean }[]>('/yonetim/personel');
  const [form, setForm] = useState<{ id?: string; ad: string; rol: Rol; aktif: boolean; pin: string } | null>(null);

  const kaydet = async () => {
    if (!form) return;
    const govde: Record<string, unknown> = { ad: form.ad.trim(), rol: form.rol, aktif: form.aktif };
    if (form.pin) govde.pin = form.pin;
    if (!form.id) govde.sira = 0;
    const r = await islem(() => (form.id ? api.patch(`/yonetim/personel/${form.id}`, govde) : api.post('/yonetim/personel', govde)), 'Kaydedildi');
    if (r) {
      setForm(null);
      yukle();
    }
  };

  return (
    <div>
      <div className="satir-dugmeler">
        <button className="dugme ana" onClick={() => setForm({ ad: '', rol: 'garson', aktif: true, pin: '' })}>
          + Yeni personel
        </button>
      </div>
      <table className="tablo">
        <thead>
          <tr>
            <th>Ad</th>
            <th>Rol</th>
            <th>Durum</th>
          </tr>
        </thead>
        <tbody>
          {veri?.map((p) => (
            <tr key={p.id} className="tiklanir" onClick={() => setForm({ ...p, pin: '' })}>
              <td>{p.ad}</td>
              <td>{ROL_ADLARI[p.rol]}</td>
              <td>{p.aktif ? 'Aktif' : <span className="etiket gri">Pasif</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {form && (
        <Modal
          baslik={form.id ? form.ad : 'Yeni personel'}
          kapat={() => setForm(null)}
          alt={
            <button
              className="dugme ana"
              disabled={!form.ad.trim() || (!form.id && !/^\d{4,6}$/.test(form.pin)) || (!!form.pin && !/^\d{4,6}$/.test(form.pin))}
              onClick={kaydet}
            >
              Kaydet
            </button>
          }
        >
          <label className="alan">
            <span>Ad</span>
            <input value={form.ad} maxLength={60} onChange={(e) => setForm({ ...form, ad: e.target.value })} />
          </label>
          <p className="aciklama">Rol</p>
          <div className="secenek-dugmeler">
            {ROLLER.map((r) => (
              <button key={r} className={`secenek ${form.rol === r ? 'secili' : ''}`} onClick={() => setForm({ ...form, rol: r })}>
                {ROL_ADLARI[r]}
              </button>
            ))}
          </div>
          <label className="alan">
            <span>{form.id ? 'Yeni PIN (değiştirmek için)' : 'PIN (4-6 rakam)'}</span>
            <input
              inputMode="numeric"
              type="password"
              autoComplete="new-password"
              value={form.pin}
              maxLength={6}
              onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })}
            />
          </label>
          <label className="onay-kutusu">
            <input type="checkbox" checked={form.aktif} onChange={(e) => setForm({ ...form, aktif: e.target.checked })} />
            Aktif (pasif personel giriş yapamaz)
          </label>
        </Modal>
      )}
    </div>
  );
}

type IstasyonKaydi = {
  id: string;
  ad: string;
  yazici_ip: string | null;
  yedek_yazici_ip: string | null;
  ekran_var: boolean;
};

function Istasyonlar() {
  const islem = useIslem();
  const { veri, yukle } = useKaynak<IstasyonKaydi[]>('/istasyonlar');
  const ipAlani = (i: IstasyonKaydi, alan: 'yazici_ip' | 'yedek_yazici_ip', ornek: string) => (
    <input
      className="ip-alani"
      defaultValue={i[alan] ?? ''}
      placeholder={ornek}
      onBlur={async (e) => {
        const ip = e.target.value.trim() || null;
        if (ip === i[alan]) return;
        if (await islem(() => api.patch(`/yonetim/istasyonlar/${i.id}`, { [alan]: ip }), 'Kaydedildi')) yukle();
      }}
    />
  );
  return (
    <div>
      <p className="aciklama">
        Her hazırlık noktasının termal yazıcısının ağ adresini girin (ESC/POS, port 9100). Asıl yazıcı yanıt vermezse fiş yedek
        yazıcıya basılır (örneğin mutfak yazıcısı arızalanınca pastane yazıcısı). İkisi de kapalıysa fiş kaybolmaz: sırada bekler,
        yazıcı açılınca kendiliğinden basılır; sipariş bu arada mutfak ekranında görünür. Yazıcı boş bırakılırsa siparişler yalnızca
        ekranda görünür.
      </p>
      <table className="tablo">
        <thead>
          <tr>
            <th>İstasyon</th>
            <th>Yazıcı IP adresi</th>
            <th>Yedek yazıcı IP adresi</th>
          </tr>
        </thead>
        <tbody>
          {veri?.map((i) => (
            <tr key={i.id}>
              <td>{i.ad}</td>
              <td>{ipAlani(i, 'yazici_ip', 'ör. 192.168.1.50')}</td>
              <td>{ipAlani(i, 'yedek_yazici_ip', 'isteğe bağlı')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type OkcFormu = {
  id?: string;
  ad: string;
  banka: string;
  sicil_no: string;
  ip: string;
  port: string;
  surucu: OkcCihazi['surucu'];
  aktif: boolean;
  kdv_departmanlari: Record<string, number>;
};

const KDV_ORANLARI = ['0', '1', '10', '20'];
const IP_KALIBI = /^(\d{1,3}\.){3}\d{1,3}$/;

function YazarKasalar() {
  const islem = useIslem();
  const { veri, yukle } = useKaynak<OkcCihazi[]>('/yonetim/okc-cihazlari');
  const [form, setForm] = useState<OkcFormu | null>(null);

  const kaydet = async () => {
    if (!form) return;
    const govde = {
      ad: form.ad.trim(),
      banka: form.banka.trim() || null,
      sicil_no: form.sicil_no.trim() || null,
      ip: form.ip.trim() || null,
      port: form.port ? Number(form.port) : null,
      surucu: form.surucu,
      aktif: form.aktif,
      kdv_departmanlari: form.kdv_departmanlari,
    };
    const r = await islem(
      () => (form.id ? api.patch(`/yonetim/okc-cihazlari/${form.id}`, govde) : api.post('/yonetim/okc-cihazlari', govde)),
      'Kaydedildi',
    );
    if (r) {
      setForm(null);
      yukle();
    }
  };

  const gecerli =
    !!form?.ad.trim() && (!form.ip.trim() || IP_KALIBI.test(form.ip.trim())) && (!form.port || /^\d{1,5}$/.test(form.port));

  return (
    <div>
      <p className="aciklama">
        Kafedeki yeni nesil yazar kasa POS cihazları (Ingenico Move/5000 F). Nakit, kart ve yemek kartı ödemeleri seçilen cihaza
        gönderilir; fiş ve Z numarası ödemeye kaydedilir. Gerçek bağlantı için Ingenico'dan GMP-3 entegrasyon yetkisi gerekiyor;
        o gelene kadar "Simülatör" sürücüsü yalnızca deneme içindir ve <strong>mali fiş kesmez</strong>.
      </p>
      <div className="satir-dugmeler">
        <button
          className="dugme ana"
          onClick={() =>
            setForm({ ad: '', banka: '', sicil_no: '', ip: '', port: '', surucu: 'simulator', aktif: true, kdv_departmanlari: { '0': 1, '1': 2, '10': 3, '20': 4 } })
          }
        >
          + Yeni cihaz
        </button>
      </div>
      <table className="tablo">
        <thead>
          <tr>
            <th>Ad</th>
            <th>Banka</th>
            <th>Sicil no</th>
            <th>Adres</th>
            <th>Sürücü</th>
            <th>Durum</th>
          </tr>
        </thead>
        <tbody>
          {veri?.map((c) => (
            <tr
              key={c.id}
              className="tiklanir"
              onClick={() =>
                setForm({
                  id: c.id,
                  ad: c.ad,
                  banka: c.banka ?? '',
                  sicil_no: c.sicil_no ?? '',
                  ip: c.ip ?? '',
                  port: c.port ? String(c.port) : '',
                  surucu: c.surucu,
                  aktif: c.aktif,
                  kdv_departmanlari: c.kdv_departmanlari,
                })
              }
            >
              <td>{c.ad}</td>
              <td>{c.banka ?? '—'}</td>
              <td>{c.sicil_no ?? '—'}</td>
              <td>{c.ip ? `${c.ip}${c.port ? `:${c.port}` : ''}` : '—'}</td>
              <td>{c.surucu === 'simulator' ? <span className="etiket gri">Simülatör</span> : 'Ingenico GMP-3'}</td>
              <td>{c.aktif ? 'Aktif' : <span className="etiket gri">Pasif</span>}</td>
            </tr>
          ))}
          {veri?.length === 0 && (
            <tr>
              <td colSpan={6}>Henüz cihaz yok. Cihaz eklenene kadar ödemeler yazar kasaya gönderilmeden kaydedilir.</td>
            </tr>
          )}
        </tbody>
      </table>
      {form && (
        <Modal
          baslik={form.id ? form.ad : 'Yeni yazar kasa POS'}
          kapat={() => setForm(null)}
          alt={
            <button className="dugme ana" disabled={!gecerli} onClick={kaydet}>
              Kaydet
            </button>
          }
        >
          <label className="alan">
            <span>Ad (ödeme ekranında görünür)</span>
            <input value={form.ad} maxLength={40} placeholder="ör. Garanti POS" onChange={(e) => setForm({ ...form, ad: e.target.value })} />
          </label>
          <label className="alan">
            <span>Banka</span>
            <input value={form.banka} maxLength={40} onChange={(e) => setForm({ ...form, banka: e.target.value })} />
          </label>
          <label className="alan">
            <span>Mali sicil no (cihazın arka etiketinde)</span>
            <input value={form.sicil_no} maxLength={40} onChange={(e) => setForm({ ...form, sicil_no: e.target.value })} />
          </label>
          <label className="alan">
            <span>IP adresi ve port (cihazın kafe Wi-Fi'ındaki sabit adresi)</span>
            <div className="satir-dugmeler">
              <input className="ip-alani" value={form.ip} placeholder="192.168.1.51" onChange={(e) => setForm({ ...form, ip: e.target.value })} />
              <input
                className="ip-alani"
                inputMode="numeric"
                value={form.port}
                placeholder="port"
                onChange={(e) => setForm({ ...form, port: e.target.value.replace(/\D/g, '') })}
              />
            </div>
          </label>
          <p className="aciklama">Sürücü</p>
          <div className="secenek-dugmeler">
            <button className={`secenek ${form.surucu === 'simulator' ? 'secili' : ''}`} onClick={() => setForm({ ...form, surucu: 'simulator' })}>
              Simülatör (deneme)
            </button>
            <button
              className={`secenek ${form.surucu === 'ingenico_gmp3' ? 'secili' : ''}`}
              onClick={() => setForm({ ...form, surucu: 'ingenico_gmp3' })}
            >
              Ingenico GMP-3 (hazırlanıyor)
            </button>
          </div>
          <p className="aciklama">KDV oranı → cihazdaki departman numarası (cihazdaki tanımla aynı olmalı)</p>
          <div className="secenek-dugmeler">
            {KDV_ORANLARI.map((o) => (
              <label key={o} className="alan">
                <span>%{o}</span>
                <input
                  className="ip-alani"
                  inputMode="numeric"
                  value={form.kdv_departmanlari[o] ?? ''}
                  onChange={(e) => {
                    const n = Number(e.target.value.replace(/\D/g, ''));
                    const d = { ...form.kdv_departmanlari };
                    if (n >= 1 && n <= 8) d[o] = n;
                    else delete d[o];
                    setForm({ ...form, kdv_departmanlari: d });
                  }}
                />
              </label>
            ))}
          </div>
          <label className="onay-kutusu">
            <input type="checkbox" checked={form.aktif} onChange={(e) => setForm({ ...form, aktif: e.target.checked })} />
            Aktif (pasif cihaz ödeme ekranında görünmez)
          </label>
        </Modal>
      )}
    </div>
  );
}

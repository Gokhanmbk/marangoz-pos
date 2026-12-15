import { useMemo, useState } from 'react';
import { tl, type AdisyonDetayi, type AdisyonSatiri, type Menu, type Secenek, type Urun } from '@marangoz/shared';
import { api, IstekHatasi, yeniKimlik } from '../api';
import { gidenKutusu, useGidenKutusu } from '../gidenKutusu';
import { useBildir } from '../bilesenler/Bildirim';
import { useIslem } from '../bilesenler/Islem';
import { MasaSecici } from '../bilesenler/MasaSecici';
import { Modal } from '../bilesenler/Modal';
import { gecenSure, saat, useDakika, useKaynak } from '../kancalar';
import { useOturum } from '../Uygulama';
import { OdemePaneli } from './OdemePaneli';

interface SepetKalemi {
  anahtar: string;
  urun: Urun;
  miktar: number;
  secenekler: Secenek[];
  not: string;
}

type IslemCevabi = { adisyon: AdisyonDetayi; adisyon_id: string; diger_adisyon_id?: string; yazdirma_hatalari?: string[] };

const IPTAL_SEBEPLERI = ['Yanlış sipariş', 'Müşteri vazgeçti', 'Ürün bitti', 'Kalite sorunu', 'Geç geldi'];
const IKRAM_SEBEPLERI = ['Daimi müşteri', 'Gecikme telafisi', 'Yönetici ikramı', 'Personel'];
const INDIRIM_SEBEPLERI = ['Daimi müşteri', 'Personel indirimi', 'Gecikme telafisi', 'Kampanya'];

export function AdisyonEkrani({ adisyonId }: { adisyonId: string }) {
  const { git } = useOturum();
  const islem = useIslem();
  const bildir = useBildir();
  useDakika();

  const { veri: a, setVeri } = useKaynak<AdisyonDetayi>(
    `/adisyonlar/${adisyonId}`,
    (o) => (o.tip === 'adisyon' && o.adisyon_id === adisyonId) || o.tip === 'mutfak',
  );
  const { veri: menu } = useKaynak<Menu>('/menu', (o) => o.tip === 'menu');

  const [sepet, setSepet] = useState<SepetKalemi[]>([]);
  const bekleyenler = useGidenKutusu().filter((b) => b.adisyon_id === adisyonId);
  const [secili, setSecili] = useState<Set<string>>(new Set());
  const [secenekUrunu, setSecenekUrunu] = useState<Urun | null>(null);
  const [satirIslemi, setSatirIslemi] = useState<'iptal' | 'ikram' | 'aktar' | null>(null);
  const [aktarMiktarlari, setAktarMiktarlari] = useState<{ satir_id: string; miktar: number }[] | null>(null);
  const [modal, setModal] = useState<null | 'indirim' | 'tasi' | 'birlestir' | 'odeme' | 'bilgi' | 'gecmis'>(null);

  const acik = a ? a.durum === 'acik' || a.durum === 'hesap_istendi' : false;
  const aktifSatirlar = a?.satirlar.filter((s) => !s.iptal) ?? [];
  const iptalSatirlar = a?.satirlar.filter((s) => s.iptal) ?? [];
  const seciliSatirlar = aktifSatirlar.filter((s) => secili.has(s.id));
  const sepetToplami = sepet.reduce((t, k) => t + (k.urun.fiyat + k.secenekler.reduce((x, s) => x + s.ek_fiyat, 0)) * k.miktar, 0);
  const gonderilmemis = aktifSatirlar.some((s) => !s.gonderildi);

  const cevapIsle = (r: IslemCevabi | undefined) => {
    if (!r) return false;
    if (r.adisyon.id === adisyonId) setVeri(r.adisyon);
    setSecili(new Set());
    return true;
  };

  // --- Sepet -------------------------------------------------------------------
  const sepeteEkle = (urun: Urun, secenekler: Secenek[] = [], not = '', miktar = 1) => {
    setSepet((s) => {
      const anahtar = `${urun.id}|${secenekler.map((x) => x.id).sort().join(',')}|${not}`;
      const var_ = s.find((k) => k.anahtar === anahtar);
      if (var_) return s.map((k) => (k === var_ ? { ...k, miktar: k.miktar + miktar } : k));
      return [...s, { anahtar, urun, secenekler, not, miktar }];
    });
  };
  const urunaDokun = (u: Urun) => (u.secenek_grubu_idleri.length > 0 ? setSecenekUrunu(u) : sepeteEkle(u));

  const gonder = async () => {
    // Aynı sipariş, tekrar denense de sunucuda bir kez işlenir
    const istekId = yeniKimlik();
    let kuyruga = false;
    const r = await islem<IslemCevabi | null>(async () => {
      if (sepet.length > 0) {
        const govde = {
          gonder: true,
          kalemler: sepet.map((k) => ({
            urun_id: k.urun.id,
            miktar: k.miktar,
            secenek_idleri: k.secenekler.map((s) => s.id),
            not: k.not || null,
          })),
        };
        try {
          return await api.post<IslemCevabi>(`/adisyonlar/${adisyonId}/satirlar`, govde, { istekId });
        } catch (e) {
          if (!(e instanceof IstekHatasi) || e.durum !== 0) throw e;
          // Wi-Fi yok: sipariş tablette saklanır, bağlantı gelince kendiliğinden gider
          gidenKutusu.ekle({
            istek_id: istekId,
            adisyon_id: adisyonId,
            baslik: a?.masa_adi ? `Masa ${a.masa_adi}` : `Adisyon #${a?.no ?? ''}`,
            govde,
            ozet: sepet.map((k) => ({
              ad: k.urun.ad + (k.secenekler.length ? ` (${k.secenekler.map((x) => x.ad).join(', ')})` : ''),
              miktar: k.miktar,
              tutar: (k.urun.fiyat + k.secenekler.reduce((t, x) => t + x.ek_fiyat, 0)) * k.miktar,
            })),
          });
          kuyruga = true;
          return null;
        }
      }
      return api.post<IslemCevabi>(`/adisyonlar/${adisyonId}/gonder`);
    });
    if (kuyruga) {
      setSepet([]);
      bildir('Bağlantı yok: sipariş tablette saklandı, bağlantı gelince kendiliğinden gönderilecek', 'hata');
      return false;
    }
    if (r && cevapIsle(r)) {
      setSepet([]);
      // Yazıcısı yanıt vermeyen istasyon varsa garson fişin basılmadığını bilsin
      if (r.yazdirma_hatalari?.length) r.yazdirma_hatalari.forEach((m) => bildir(`Sipariş gönderildi. ${m}`, 'hata'));
      else bildir('Sipariş gönderildi', 'basari');
    }
    return !!r;
  };

  const salonaDon = () => {
    if (sepet.length > 0 && !confirm('Gönderilmemiş ürünler silinecek. Çıkılsın mı?')) return;
    git({ ad: 'salon' });
  };

  // --- Satır işlemleri ----------------------------------------------------------
  const secimDegistir = (s: AdisyonSatiri) => {
    if (!acik || s.odendi) return;
    setSecili((x) => {
      const y = new Set(x);
      y.has(s.id) ? y.delete(s.id) : y.add(s.id);
      return y;
    });
  };

  const satirIslemiUygula = async (miktarlar: { satir_id: string; miktar: number }[], sebep: string) => {
    if (satirIslemi === 'aktar') {
      setAktarMiktarlari(miktarlar);
      setSatirIslemi(null);
      return;
    }
    const tur = satirIslemi!;
    // Mutfağa gönderilmiş satırlar önce: onay gerekirse hiçbir satır işlenmeden istenir
    const sirali = [...miktarlar].sort(
      (x, y) => Number(aktifSatirlar.find((s) => s.id === y.satir_id)?.gonderildi) - Number(aktifSatirlar.find((s) => s.id === x.satir_id)?.gonderildi),
    );
    const r = await islem<IslemCevabi>(async (onay) => {
      let son: IslemCevabi | undefined;
      for (const m of sirali) {
        son = await api.post<IslemCevabi>(`/adisyonlar/${adisyonId}/satirlar/${m.satir_id}/${tur}`, { miktar: m.miktar, sebep, onay });
      }
      return son!;
    }, tur === 'iptal' ? 'İptal edildi' : 'İkram edildi');
    if (cevapIsle(r)) setSatirIslemi(null);
  };

  const aktar = async (hedefMasaId: string) => {
    const r = await islem<IslemCevabi>(
      () => api.post(`/adisyonlar/${adisyonId}/aktar`, { hedef_masa_id: hedefMasaId, satirlar: aktarMiktarlari }),
      'Ürünler aktarıldı',
    );
    setAktarMiktarlari(null);
    if (cevapIsle(r) && r!.adisyon.durum === 'iptal') git({ ad: 'salon' });
  };

  const tasi = async (masaId: string) => {
    const r = await islem<IslemCevabi>(() => api.post(`/adisyonlar/${adisyonId}/tasi`, { masa_id: masaId }), 'Masa taşındı');
    setModal(null);
    cevapIsle(r);
  };

  const birlestir = async (hedefAdisyonId: string) => {
    const r = await islem<IslemCevabi>(
      () => api.post(`/adisyonlar/${adisyonId}/birlestir`, { hedef_adisyon_id: hedefAdisyonId }),
      'Masalar birleştirildi',
    );
    setModal(null);
    if (r) git({ ad: 'adisyon', id: r.adisyon_id });
  };

  const hesapIste = async () => cevapIsle(await islem<IslemCevabi>(() => api.post(`/adisyonlar/${adisyonId}/hesap-iste`), 'Hesap istendi'));

  const kapat = async () => {
    const r = await islem<IslemCevabi>(() => api.post(`/adisyonlar/${adisyonId}/kapat`));
    if (r) {
      bildir(r.adisyon.durum === 'iptal' ? 'Boş adisyon kapatıldı' : 'Hesap kapatıldı', 'basari');
      git({ ad: 'salon' });
    }
  };

  const odemeyeGec = async () => {
    if (sepet.length > 0 && !(await gonder())) return;
    setModal('odeme');
  };

  if (!a || !menu) return <div className="ortala">Yükleniyor…</div>;

  const baslik = a.masa_adi ? `Masa ${a.masa_adi}` : `${a.tur === 'paket' ? 'Paket' : 'Gel-al'} #${a.no}`;

  return (
    <div className="adisyon-ekrani">
      <section className="adisyon-sol">
        <header className="adisyon-baslik">
          <button className="dugme hayalet" onClick={salonaDon}>
            ‹ Salon
          </button>
          <div className="adisyon-baslik-metin">
            <h2>
              {baslik} <small>#{a.no}</small>
            </h2>
            <span>
              {a.garson_adi} · {saat(a.acilis_zamani)} ({gecenSure(a.acilis_zamani)})
              {a.kisi_sayisi ? ` · ${a.kisi_sayisi} kişi` : ''}
              {a.musteri_adi ? ` · ${a.musteri_adi}` : ''}
            </span>
          </div>
          <div className="baslik-dugmeler">
            {acik && (
              <button className="dugme kucuk" onClick={() => setModal('bilgi')}>
                Kişi
              </button>
            )}
            <button className="dugme kucuk" onClick={() => setModal('gecmis')}>
              Geçmiş
            </button>
          </div>
        </header>

        {!acik && <div className="uyari">Bu adisyon {DURUM_ADI[a.durum]}.</div>}
        {a.durum === 'hesap_istendi' && <div className="uyari mavi">Hesap istendi</div>}

        <div className="satirlar">
          {sepet.map((k) => (
            <div key={k.anahtar} className="satir sepet">
              <div className="satir-ana">
                <span className="satir-ad">{k.urun.ad}</span>
                {k.secenekler.length > 0 && <span className="satir-secenek">{k.secenekler.map((s) => s.ad).join(', ')}</span>}
                {k.not && <span className="satir-not">Not: {k.not}</span>}
              </div>
              <div className="adet-kontrol">
                <button
                  onClick={() =>
                    setSepet((s) => s.flatMap((x) => (x !== k ? [x] : x.miktar > 1 ? [{ ...x, miktar: x.miktar - 1 }] : [])))
                  }
                >
                  −
                </button>
                <span>{k.miktar}</span>
                <button onClick={() => setSepet((s) => s.map((x) => (x === k ? { ...x, miktar: x.miktar + 1 } : x)))}>+</button>
              </div>
              <span className="satir-tutar">{tl((k.urun.fiyat + k.secenekler.reduce((t, s) => t + s.ek_fiyat, 0)) * k.miktar)}</span>
            </div>
          ))}
          {bekleyenler.map((b) =>
            b.ozet.map((k, i) => (
              <div key={b.istek_id + i} className={`satir bekleyen ${b.hata ? 'hatali' : ''}`}>
                <div className="satir-ana">
                  <span className="satir-ad">
                    {k.miktar} × {k.ad}
                  </span>
                  <span className="satir-secenek">{b.hata ? `Gönderilemedi: ${b.hata}` : '⏳ Bağlantı bekleniyor, kendiliğinden gönderilecek'}</span>
                </div>
                <span className="satir-tutar">{tl(k.tutar)}</span>
              </div>
            )),
          )}
          {aktifSatirlar.map((s) => (
            <SatirGorunumu key={s.id} s={s} secili={secili.has(s.id)} dokun={() => secimDegistir(s)} />
          ))}
          {iptalSatirlar.length > 0 && (
            <details className="iptaller">
              <summary>{iptalSatirlar.length} iptal edilen ürün</summary>
              {iptalSatirlar.map((s) => (
                <SatirGorunumu key={s.id} s={s} secili={false} dokun={() => {}} />
              ))}
            </details>
          )}
          {sepet.length === 0 && aktifSatirlar.length === 0 && bekleyenler.length === 0 && <p className="bos-mesaj">Sağdan ürün seçin.</p>}
        </div>

        <div className="toplamlar">
          {a.indirim > 0 && (
            <div>
              <span>İndirim</span>
              <span>−{tl(a.indirim)}</span>
            </div>
          )}
          {a.odenen > 0 && (
            <div>
              <span>Ödenen</span>
              <span>{tl(a.odenen)}</span>
            </div>
          )}
          {sepet.length > 0 && (
            <div className="sepet-toplam">
              <span>Gönderilmemiş</span>
              <span>+{tl(sepetToplami)}</span>
            </div>
          )}
          <div className="genel">
            <span>{a.odenen > 0 ? 'Kalan' : 'Toplam'}</span>
            <span>{tl(a.kalan + sepetToplami)}</span>
          </div>
        </div>

        {acik && (
          <div className="islem-cubugu">
            {secili.size > 0 ? (
              <>
                <span className="secim-bilgi">{secili.size} ürün seçili</span>
                <button className="dugme" onClick={() => setSatirIslemi('iptal')}>
                  İptal
                </button>
                <button className="dugme" onClick={() => setSatirIslemi('ikram')}>
                  İkram
                </button>
                <button className="dugme" onClick={() => setSatirIslemi('aktar')}>
                  Aktar
                </button>
                <button className="dugme" onClick={() => setModal('indirim')}>
                  İndirim
                </button>
                <button className="dugme hayalet" onClick={() => setSecili(new Set())}>
                  Seçimi kaldır
                </button>
              </>
            ) : (
              <>
                <button className="dugme" onClick={() => setModal('tasi')}>
                  Taşı
                </button>
                <button className="dugme" onClick={() => setModal('birlestir')}>
                  Birleştir
                </button>
                <button className="dugme" disabled={aktifSatirlar.length === 0} onClick={() => setModal('indirim')}>
                  İndirim
                </button>
                <button className="dugme" disabled={aktifSatirlar.length === 0} onClick={hesapIste}>
                  Hesap iste
                </button>
                {a.kalan === 0 && sepet.length === 0 ? (
                  <button className="dugme ana" onClick={kapat}>
                    {aktifSatirlar.length === 0 ? 'Masayı boşalt' : 'Hesabı kapat'}
                  </button>
                ) : (
                  <button className="dugme mavi" onClick={odemeyeGec}>
                    Ödeme
                  </button>
                )}
              </>
            )}
            {(sepet.length > 0 || gonderilmemis) && (
              <button className="dugme ana genis" onClick={gonder}>
                Gönder
              </button>
            )}
          </div>
        )}
      </section>

      {acik && (
        <section className="adisyon-sag">
          <UrunSecici menu={menu} dokun={urunaDokun} />
        </section>
      )}

      {secenekUrunu && (
        <SecenekModal
          urun={secenekUrunu}
          menu={menu}
          kapat={() => setSecenekUrunu(null)}
          ekle={(sec, not, miktar) => {
            sepeteEkle(secenekUrunu, sec, not, miktar);
            setSecenekUrunu(null);
          }}
        />
      )}

      {satirIslemi && (
        <SatirIslemModal
          tur={satirIslemi}
          satirlar={seciliSatirlar}
          kapat={() => setSatirIslemi(null)}
          uygula={satirIslemiUygula}
        />
      )}

      {aktarMiktarlari && (
        <MasaSecici
          baslik="Ürünlerin aktarılacağı masa"
          filtre="hepsi"
          haric={a.masa_id}
          kapat={() => setAktarMiktarlari(null)}
          sec={(m) => aktar(m.id)}
        />
      )}

      {modal === 'tasi' && (
        <MasaSecici baslik="Taşınacak boş masa" filtre="bos" haric={a.masa_id} kapat={() => setModal(null)} sec={(m) => tasi(m.id)} />
      )}

      {modal === 'birlestir' && (
        <MasaSecici
          baslik="Hangi masayla birleştirilsin? (Bu hesap seçilen masaya eklenir)"
          filtre="dolu"
          haric={a.masa_id}
          kapat={() => setModal(null)}
          sec={(m) => m.adisyon && birlestir(m.adisyon.id)}
        />
      )}

      {modal === 'indirim' && (
        <IndirimModal
          satirlar={seciliSatirlar.length > 0 ? seciliSatirlar : aktifSatirlar.filter((s) => !s.odendi && !s.ikram)}
          kapat={() => setModal(null)}
          uygula={async (g) => {
            const r = await islem<IslemCevabi>(
              (onay) =>
                api.post(`/adisyonlar/${adisyonId}/indirim`, {
                  ...g,
                  satir_idleri: seciliSatirlar.length > 0 ? seciliSatirlar.map((s) => s.id) : undefined,
                  onay,
                }),
              'İndirim uygulandı',
            );
            if (cevapIsle(r)) setModal(null);
          }}
        />
      )}

      {modal === 'bilgi' && (
        <BilgiModal
          adisyon={a}
          kapat={() => setModal(null)}
          kaydet={async (kisi, musteri) => {
            const r = await islem<IslemCevabi>(() =>
              api.post(`/adisyonlar/${adisyonId}/bilgi`, { kisi_sayisi: kisi, musteri_adi: musteri }),
            );
            if (cevapIsle(r)) setModal(null);
          }}
        />
      )}

      {modal === 'gecmis' && <GecmisModal adisyonId={adisyonId} kapat={() => setModal(null)} />}

      {modal === 'odeme' && (
        <OdemePaneli
          adisyon={a}
          kapat={() => setModal(null)}
          guncellendi={(yeni) => {
            setVeri(yeni);
            if (yeni.durum === 'kapali') {
              setModal(null);
              git({ ad: 'salon' });
            }
          }}
        />
      )}
    </div>
  );
}

const DURUM_ADI: Record<string, string> = {
  kapali: 'kapandı',
  iptal: 'iptal edildi',
  birlestirildi: 'başka bir masayla birleştirildi',
  acik: 'açık',
  hesap_istendi: 'hesap istendi',
};

const MUTFAK_ETIKETI: Record<string, string> = {
  bekliyor: 'Mutfakta',
  hazirlaniyor: 'Hazırlanıyor',
  hazir: 'Hazır',
  servis: '',
};

function SatirGorunumu({ s, secili, dokun }: { s: AdisyonSatiri; secili: boolean; dokun: () => void }) {
  return (
    <button className={`satir ${secili ? 'secili' : ''} ${s.iptal ? 'iptal' : ''} ${s.odendi ? 'odendi' : ''}`} onClick={dokun}>
      <span className="satir-miktar">{s.miktar}×</span>
      <div className="satir-ana">
        <span className="satir-ad">{s.urun_adi}</span>
        {s.secenekler.length > 0 && <span className="satir-secenek">{s.secenekler.map((x) => x.ad).join(', ')}</span>}
        {s.not && <span className="satir-not">Not: {s.not}</span>}
        <span className="etiketler">
          {!s.gonderildi && !s.iptal && <span className="etiket turuncu">Gönderilmedi</span>}
          {s.gonderildi && !s.iptal && MUTFAK_ETIKETI[s.mutfak_durumu] && (
            <span className={`etiket ${s.mutfak_durumu === 'hazir' ? 'yesil' : ''}`}>{MUTFAK_ETIKETI[s.mutfak_durumu]}</span>
          )}
          {s.ikram && <span className="etiket mavi">İkram</span>}
          {s.indirim_tutari > 0 && <span className="etiket mavi">İndirim −{tl(s.indirim_tutari)}</span>}
          {s.odendi && <span className="etiket gri">Ödendi</span>}
          {s.iptal && <span className="etiket kirmizi">İptal: {s.iptal_sebebi}</span>}
        </span>
      </div>
      <span className="satir-tutar">
        {s.ikram || s.indirim_tutari > 0 ? <s>{tl(s.brut_tutar)}</s> : null} {tl(s.tutar)}
      </span>
    </button>
  );
}

function UrunSecici({ menu, dokun }: { menu: Menu; dokun: (u: Urun) => void }) {
  const [kategori, setKategori] = useState(menu.kategoriler[0]?.id);
  const [arama, setArama] = useState('');
  const urunler = useMemo(() => {
    const a = arama.trim().toLocaleLowerCase('tr');
    return a ? menu.urunler.filter((u) => u.ad.toLocaleLowerCase('tr').includes(a)) : menu.urunler.filter((u) => u.kategori_id === kategori);
  }, [menu, kategori, arama]);
  const renk = (u: Urun) => menu.kategoriler.find((k) => k.id === u.kategori_id)?.renk;

  return (
    <>
      <div className="kategori-sekmeleri">
        <input className="arama" placeholder="Ürün ara…" value={arama} onChange={(e) => setArama(e.target.value)} />
        {menu.kategoriler.map((k) => (
          <button
            key={k.id}
            className={`kategori ${k.id === kategori && !arama ? 'aktif' : ''}`}
            style={{ '--renk': k.renk } as React.CSSProperties}
            onClick={() => {
              setKategori(k.id);
              setArama('');
            }}
          >
            {k.ad}
          </button>
        ))}
      </div>
      <div className="urun-izgara">
        {urunler.map((u) => (
          <button key={u.id} className="urun" style={{ '--renk': renk(u) } as React.CSSProperties} onClick={() => dokun(u)}>
            <span className="urun-ad">{u.ad}</span>
            <span className="urun-fiyat">{tl(u.fiyat)}</span>
          </button>
        ))}
        {urunler.length === 0 && <p className="bos-mesaj">Ürün bulunamadı.</p>}
      </div>
    </>
  );
}

function SecenekModal(p: {
  urun: Urun;
  menu: Menu;
  kapat: () => void;
  ekle: (s: Secenek[], not: string, miktar: number) => void;
}) {
  const gruplar = p.urun.secenek_grubu_idleri.map((id) => p.menu.secenek_gruplari.find((g) => g.id === id)!).filter(Boolean);
  const [secim, setSecim] = useState<Record<string, string[]>>({});
  const [not, setNot] = useState('');
  const [miktar, setMiktar] = useState(1);
  const eksik = gruplar.filter((g) => g.zorunlu && !(secim[g.id]?.length > 0));
  const secilenler = gruplar.flatMap((g) => g.secenekler.filter((s) => secim[g.id]?.includes(s.id)));
  const birim = p.urun.fiyat + secilenler.reduce((t, s) => t + s.ek_fiyat, 0);

  const degistir = (grupId: string, coklu: boolean, secId: string) =>
    setSecim((x) => {
      const mevcut = x[grupId] ?? [];
      if (coklu) return { ...x, [grupId]: mevcut.includes(secId) ? mevcut.filter((i) => i !== secId) : [...mevcut, secId] };
      return { ...x, [grupId]: mevcut.includes(secId) ? [] : [secId] };
    });

  return (
    <Modal
      baslik={p.urun.ad}
      kapat={p.kapat}
      alt={
        <>
          <div className="adet-kontrol buyuk">
            <button onClick={() => setMiktar((m) => Math.max(1, m - 1))}>−</button>
            <span>{miktar}</span>
            <button onClick={() => setMiktar((m) => m + 1)}>+</button>
          </div>
          <button className="dugme ana" disabled={eksik.length > 0} onClick={() => p.ekle(secilenler, not.trim(), miktar)}>
            Ekle · {tl(birim * miktar)}
          </button>
        </>
      }
    >
      {gruplar.map((g) => (
        <fieldset key={g.id} className="secenek-grubu">
          <legend>
            {g.ad} {g.zorunlu && <span className="zorunlu">zorunlu</span>} {g.coklu && <small>(birden fazla seçilebilir)</small>}
          </legend>
          <div className="secenek-dugmeler">
            {g.secenekler.map((s) => (
              <button
                key={s.id}
                className={`secenek ${secim[g.id]?.includes(s.id) ? 'secili' : ''}`}
                onClick={() => degistir(g.id, g.coklu, s.id)}
              >
                {s.ad}
                {s.ek_fiyat > 0 && <small> +{tl(s.ek_fiyat)}</small>}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      <label className="alan">
        <span>Not (mutfağa iletilir)</span>
        <input value={not} maxLength={200} onChange={(e) => setNot(e.target.value)} placeholder="ör. buzsuz, az pişmiş" />
      </label>
    </Modal>
  );
}

function SatirIslemModal(p: {
  tur: 'iptal' | 'ikram' | 'aktar';
  satirlar: AdisyonSatiri[];
  kapat: () => void;
  uygula: (m: { satir_id: string; miktar: number }[], sebep: string) => void;
}) {
  const [miktarlar, setMiktarlar] = useState<Record<string, number>>(Object.fromEntries(p.satirlar.map((s) => [s.id, s.miktar])));
  const [sebep, setSebep] = useState('');
  const sebepGerekli = p.tur === 'ikram' || (p.tur === 'iptal' && p.satirlar.some((s) => s.gonderildi));
  const sebepler = p.tur === 'iptal' ? IPTAL_SEBEPLERI : IKRAM_SEBEPLERI;
  const baslik = { iptal: 'Ürün iptali', ikram: 'İkram', aktar: 'Başka masaya aktar' }[p.tur];

  return (
    <Modal
      baslik={baslik}
      kapat={p.kapat}
      alt={
        <>
          <button className="dugme" onClick={p.kapat}>
            Vazgeç
          </button>
          <button
            className={`dugme ${p.tur === 'iptal' ? 'kirmizi' : 'ana'}`}
            disabled={sebepGerekli && !sebep.trim()}
            onClick={() =>
              p.uygula(
                p.satirlar.map((s) => ({ satir_id: s.id, miktar: miktarlar[s.id] })),
                sebep.trim(),
              )
            }
          >
            {p.tur === 'aktar' ? 'Masa seç' : 'Onayla'}
          </button>
        </>
      }
    >
      <div className="islem-satirlari">
        {p.satirlar.map((s) => (
          <div key={s.id} className="islem-satiri">
            <span>
              {s.urun_adi}
              {s.gonderildi && p.tur === 'iptal' && <small className="uyari-metni"> (mutfağa gitti)</small>}
            </span>
            {s.miktar > 1 ? (
              <div className="adet-kontrol">
                <button onClick={() => setMiktarlar((m) => ({ ...m, [s.id]: Math.max(1, m[s.id] - 1) }))}>−</button>
                <span>
                  {miktarlar[s.id]}/{s.miktar}
                </span>
                <button onClick={() => setMiktarlar((m) => ({ ...m, [s.id]: Math.min(s.miktar, m[s.id] + 1) }))}>+</button>
              </div>
            ) : (
              <span>1 adet</span>
            )}
          </div>
        ))}
      </div>
      {p.tur !== 'aktar' && (
        <>
          <p className="aciklama">Sebep{sebepGerekli ? '' : ' (isteğe bağlı)'}</p>
          <div className="secenek-dugmeler">
            {sebepler.map((x) => (
              <button key={x} className={`secenek ${sebep === x ? 'secili' : ''}`} onClick={() => setSebep(x)}>
                {x}
              </button>
            ))}
          </div>
          <label className="alan">
            <input value={sebep} maxLength={200} onChange={(e) => setSebep(e.target.value)} placeholder="veya sebep yazın" />
          </label>
        </>
      )}
    </Modal>
  );
}

function IndirimModal(p: {
  satirlar: AdisyonSatiri[];
  kapat: () => void;
  uygula: (g: { yuzde?: number; tutar?: number; sebep: string }) => void;
}) {
  const [tur, setTur] = useState<'yuzde' | 'tutar'>('yuzde');
  const [deger, setDeger] = useState('10');
  const [sebep, setSebep] = useState('');
  const brut = p.satirlar.reduce((t, s) => t + s.brut_tutar, 0);
  const sayi = parseFloat(deger.replace(',', '.')) || 0;
  const indirim = tur === 'yuzde' ? Math.round((brut * sayi) / 100) : Math.round(sayi * 100);
  const gecerli = sebep.trim() && sayi >= 0 && (tur === 'yuzde' ? sayi <= 100 : indirim <= brut);

  return (
    <Modal
      baslik={`İndirim · ${p.satirlar.length} ürün (${tl(brut)})`}
      kapat={p.kapat}
      alt={
        <>
          <button className="dugme" onClick={p.kapat}>
            Vazgeç
          </button>
          <button
            className="dugme ana"
            disabled={!gecerli}
            onClick={() => p.uygula(tur === 'yuzde' ? { yuzde: sayi, sebep: sebep.trim() } : { tutar: indirim, sebep: sebep.trim() })}
          >
            {sayi === 0 ? 'İndirimi kaldır' : `−${tl(indirim)} uygula`}
          </button>
        </>
      }
    >
      <div className="secenek-dugmeler">
        <button className={`secenek ${tur === 'yuzde' ? 'secili' : ''}`} onClick={() => setTur('yuzde')}>
          Yüzde (%)
        </button>
        <button className={`secenek ${tur === 'tutar' ? 'secili' : ''}`} onClick={() => setTur('tutar')}>
          Tutar (₺)
        </button>
        {tur === 'yuzde' &&
          [5, 10, 15, 20, 50, 100].map((y) => (
            <button key={y} className={`secenek ${deger === String(y) ? 'secili' : ''}`} onClick={() => setDeger(String(y))}>
              %{y}
            </button>
          ))}
      </div>
      <label className="alan">
        <span>{tur === 'yuzde' ? 'Yüzde' : 'Tutar (₺)'}</span>
        <input inputMode="decimal" value={deger} onChange={(e) => setDeger(e.target.value)} />
      </label>
      <p className="aciklama">Sebep</p>
      <div className="secenek-dugmeler">
        {INDIRIM_SEBEPLERI.map((x) => (
          <button key={x} className={`secenek ${sebep === x ? 'secili' : ''}`} onClick={() => setSebep(x)}>
            {x}
          </button>
        ))}
      </div>
      <label className="alan">
        <input value={sebep} maxLength={200} onChange={(e) => setSebep(e.target.value)} placeholder="veya sebep yazın" />
      </label>
    </Modal>
  );
}

function BilgiModal(p: { adisyon: AdisyonDetayi; kapat: () => void; kaydet: (kisi: number | null, musteri: string | null) => void }) {
  const [kisi, setKisi] = useState(p.adisyon.kisi_sayisi ?? 0);
  const [musteri, setMusteri] = useState(p.adisyon.musteri_adi ?? '');
  return (
    <Modal
      baslik="Masa bilgisi"
      kapat={p.kapat}
      alt={
        <button className="dugme ana" onClick={() => p.kaydet(kisi || null, musteri.trim() || null)}>
          Kaydet
        </button>
      }
    >
      <p className="aciklama">Kişi sayısı</p>
      <div className="secenek-dugmeler">
        {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
          <button key={n} className={`secenek ${kisi === n ? 'secili' : ''}`} onClick={() => setKisi(n)}>
            {n}
          </button>
        ))}
      </div>
      <label className="alan">
        <span>Müşteri adı (isteğe bağlı)</span>
        <input value={musteri} maxLength={100} onChange={(e) => setMusteri(e.target.value)} />
      </label>
    </Modal>
  );
}

const OLAY_ADI: Record<string, string> = {
  adisyon_acildi: 'Adisyon açıldı',
  satir_eklendi: 'Ürün eklendi',
  mutfaga_gonderildi: 'Mutfağa gönderildi',
  satir_silindi: 'Gönderilmeden silindi',
  satir_iptal: 'İptal',
  ikram: 'İkram',
  indirim: 'İndirim',
  masa_tasindi: 'Masa taşındı',
  birlestirildi: 'Başka masayla birleştirildi',
  birlestirme_alindi: 'Başka masa bu masaya birleştirildi',
  urun_aktarildi: 'Ürün aktarıldı',
  urun_alindi: 'Başka masadan ürün alındı',
  hesap_istendi: 'Hesap istendi',
  bilgi_degisti: 'Masa bilgisi değişti',
  odeme_alindi: 'Ödeme alındı',
  odeme_iptal: 'Ödeme iptal edildi',
  adisyon_kapandi: 'Hesap kapandı',
  bos_kapatildi: 'Boş adisyon kapatıldı',
};

function GecmisModal({ adisyonId, kapat }: { adisyonId: string; kapat: () => void }) {
  const { veri } = useKaynak<any[]>(`/adisyonlar/${adisyonId}/olaylar`);
  const ozet = (o: any): string => {
    const s = o.sonraki;
    if (Array.isArray(s)) return s.map((x: any) => `${x.miktar}× ${x.urun_adi}`).join(', ');
    if (s?.satirlar && Array.isArray(s.satirlar)) return s.satirlar.map((x: any) => `${x.miktar}× ${x.urun_adi}`).join(', ');
    if (o.olay_tipi === 'odeme_alindi') return `${tl(s.tutar)} (${s.yontem})`;
    if (o.olay_tipi === 'satir_iptal' || o.olay_tipi === 'ikram' || o.olay_tipi === 'satir_silindi') return `${s.miktar}× ${s.urun_adi}`;
    return '';
  };
  return (
    <Modal baslik="İşlem geçmişi" kapat={kapat} genis>
      <table className="tablo">
        <thead>
          <tr>
            <th>Saat</th>
            <th>İşlem</th>
            <th>Ayrıntı</th>
            <th>Personel</th>
          </tr>
        </thead>
        <tbody>
          {veri?.map((o) => (
            <tr key={o.id}>
              <td>{new Date(o.zaman).toLocaleTimeString('tr-TR')}</td>
              <td>{OLAY_ADI[o.olay_tipi] ?? o.olay_tipi}</td>
              <td>
                {ozet(o)}
                {o.sebep && <div className="kucuk-metin">Sebep: {o.sebep}</div>}
              </td>
              <td>
                {o.personel_adi}
                {o.onaylayan_adi && <div className="kucuk-metin">Onay: {o.onaylayan_adi}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

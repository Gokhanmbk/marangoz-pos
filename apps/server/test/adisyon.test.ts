import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ortamKur, ortamKapat, type Istemci, type Ortam } from './yardimci';

let o: Ortam;
let garson: Istemci;
let kasa: Istemci;
let yonetici: Istemci;

beforeAll(async () => {
  o = await ortamKur();
  garson = await o.giris('garson1');
  kasa = await o.giris('kasiyer');
  yonetici = await o.giris('yonetici');
  await kasa.post('/api/vardiya/ac', { acilis_nakdi: 50000 });
});
afterAll(() => ortamKapat(o));
beforeEach(() => {
  o.yazici.fisler = [];
});

let masaSirasi = 0;
const yeniMasa = () => o.veri.masalar[masaSirasi++];

async function masaAc(kalemler: { urun: string; miktar: number; secenekler?: string[] }[], gonder = true) {
  const masa = yeniMasa();
  const r = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: masa, kisi_sayisi: 2 });
  const id = r.adisyon.id;
  const sonuc = await garson.post(`/api/adisyonlar/${id}/satirlar`, {
    gonder,
    kalemler: kalemler.map((k) => ({
      urun_id: o.veri.urunler[k.urun],
      miktar: k.miktar,
      secenek_idleri: (k.secenekler ?? []).map((s) => o.veri.secenekler[s]),
    })),
  });
  return { masa, id, adisyon: sonuc.adisyon };
}

describe('oturum', () => {
  it('yanlış PIN reddedilir, doğru PIN ile giriş yapılır', async () => {
    const r = await o.app.inject({
      method: 'POST',
      url: '/api/oturum/giris',
      payload: { personel_id: o.veri.personel.garson2.id, pin: '0000' },
    });
    expect(r.statusCode).toBe(401);
    const ben = await garson.get('/api/oturum/ben');
    expect(ben.rol).toBe('garson');
  });

  it('oturumsuz istek reddedilir', async () => {
    const r = await o.app.inject({ method: 'GET', url: '/api/salon' });
    expect(r.statusCode).toBe(401);
  });

  it('personel listesi PIN özetlerini sızdırmaz', async () => {
    const r = await o.app.inject({ method: 'GET', url: '/api/oturum/personeller' });
    expect(r.body).not.toContain('pin');
  });
});

describe('sipariş', () => {
  it('ürün ve seçenekler eklenir, tutar ve KDV kuruş hassasiyetinde hesaplanır', async () => {
    const { adisyon } = await masaAc([
      { urun: 'Latte', miktar: 2, secenekler: ['Yulaf sütü', 'Ekstra shot'] },
      { urun: 'Çay', miktar: 3 },
    ]);
    // Latte 140 + 20 + 25 = 185 TL x2 = 370 TL; Çay 25 x 3 = 75 TL
    expect(adisyon.toplam).toBe(44500);
    const latte = adisyon.satirlar.find((s: any) => s.urun_adi === 'Latte');
    expect(latte.tutar).toBe(37000);
    expect(latte.kdv_tutari).toBe(Math.round((37000 * 10) / 110));
    expect(latte.secenekler.map((s: any) => s.ad).sort()).toEqual(['Ekstra shot', 'Yulaf sütü']);
    expect(adisyon.kdv_dokumu[0].matrah + adisyon.kdv_dokumu[0].kdv).toBe(44500);
  });

  it('zorunlu seçenek seçilmezse ürün eklenmez', async () => {
    const masa = yeniMasa();
    const r = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: masa });
    const h = await garson.dene('POST', `/api/adisyonlar/${r.adisyon.id}/satirlar`, {
      kalemler: [{ urun_id: o.veri.urunler['Türk Kahvesi'], miktar: 1 }],
    });
    expect(h.durum).toBe(400);
    expect(h.govde.hata).toContain('Şeker');
  });

  it('başka ürünün seçeneği kabul edilmez', async () => {
    const masa = yeniMasa();
    const r = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: masa });
    const h = await garson.dene('POST', `/api/adisyonlar/${r.adisyon.id}/satirlar`, {
      kalemler: [{ urun_id: o.veri.urunler['Çay'], miktar: 1, secenek_idleri: [o.veri.secenekler['Ekstra shot']] }],
    });
    expect(h.durum).toBe(400);
  });

  it('aynı masada ikinci adisyon açılamaz', async () => {
    const { masa } = await masaAc([{ urun: 'Çay', miktar: 1 }]);
    const h = await garson.dene('POST', '/api/adisyonlar', { tur: 'masa', masa_id: masa });
    expect(h.durum).toBe(409);
  });

  it('gönderimde fişler istasyonlara ayrılır, istasyonsuz ürün doğrudan servis olur', async () => {
    const { adisyon } = await masaAc([
      { urun: 'Çay', miktar: 2 },
      { urun: 'Menemen', miktar: 1 },
      { urun: 'Americano', miktar: 1 },
      { urun: 'Su', miktar: 2 },
    ]);
    const istasyonlar = o.yazici.fisler.map((f) => f.istasyon_adi).sort();
    expect(istasyonlar).toEqual(['Bar', 'Mutfak', 'Çay Ocağı']);
    const su = adisyon.satirlar.find((s: any) => s.urun_adi === 'Su');
    expect(su.mutfak_durumu).toBe('servis');
    const cayFisi = o.yazici.fisler.find((f) => f.istasyon_adi === 'Çay Ocağı')!;
    expect(cayFisi.satirlar).toEqual([{ miktar: 2, urun_adi: 'Çay', not: null, secenekler: [] }]);
  });

  it('mutfak ekranı fişleri gösterir ve durum ilerletilir', async () => {
    const { id } = await masaAc([{ urun: 'Gözleme', miktar: 1 }]);
    const mutfak = await o.giris('mutfak');
    const fisler = await mutfak.get(`/api/mutfak/${o.veri.istasyonlar.mutfak}`);
    const fis = fisler.find((f: any) => f.adisyon_id === id);
    expect(fis.satirlar[0].urun_adi).toBe('Gözleme');
    await mutfak.post('/api/mutfak/durum', { satir_idleri: [fis.satirlar[0].id], durum: 'hazir' });
    const d = await garson.get(`/api/adisyonlar/${id}`);
    expect(d.satirlar[0].mutfak_durumu).toBe('hazir');
  });
});

describe('iptal, ikram, indirim', () => {
  it('gönderilmemiş ürün garson tarafından onaysız silinir', async () => {
    const { id, adisyon } = await masaAc([{ urun: 'Çay', miktar: 2 }], false);
    const r = await garson.post(`/api/adisyonlar/${id}/satirlar/${adisyon.satirlar[0].id}/iptal`, {});
    expect(r.adisyon.toplam).toBe(0);
    expect(o.yazici.fisler).toHaveLength(0);
  });

  it('gönderilmiş ürünün iptali yönetici onayı ister; onayla kısmi iptal yapılır ve iptal fişi basılır', async () => {
    const { id, adisyon } = await masaAc([{ urun: 'Latte', miktar: 3, secenekler: [] }]);
    const satir = adisyon.satirlar[0];
    o.yazici.fisler = [];

    const h = await garson.dene('POST', `/api/adisyonlar/${id}/satirlar/${satir.id}/iptal`, { miktar: 1, sebep: 'Yanlış sipariş' });
    expect(h.durum).toBe(403);
    expect(h.govde.kod).toBe('ONAY_GEREKLI');

    const yanlis = await garson.dene('POST', `/api/adisyonlar/${id}/satirlar/${satir.id}/iptal`, {
      miktar: 1,
      sebep: 'Yanlış sipariş',
      onay: { pin: '9999' },
    });
    expect(yanlis.durum).toBe(403);

    const r = await garson.post(`/api/adisyonlar/${id}/satirlar/${satir.id}/iptal`, {
      miktar: 1,
      sebep: 'Yanlış sipariş',
      onay: { pin: o.veri.personel.yonetici.pin },
    });
    expect(r.adisyon.toplam).toBe(28000);
    const iptal = r.adisyon.satirlar.find((s: any) => s.iptal);
    expect(iptal.miktar).toBe(1);
    expect(o.yazici.fisler[0].iptal).toBe(true);

    const olaylar = await yonetici.get(`/api/adisyonlar/${id}/olaylar`);
    const olay = olaylar.find((x: any) => x.olay_tipi === 'satir_iptal');
    expect(olay.onaylayan_adi).toBe('Yönetici');
    expect(olay.personel_adi).toBe('Garson 1');
    expect(olay.sebep).toBe('Yanlış sipariş');
  });

  it('ikram tutarı sıfırlar; sebep zorunludur', async () => {
    const { id, adisyon } = await masaAc([{ urun: 'Brownie', miktar: 2 }]);
    const h = await yonetici.dene('POST', `/api/adisyonlar/${id}/satirlar/${adisyon.satirlar[0].id}/ikram`, { miktar: 1 });
    expect(h.durum).toBe(400);
    const r = await yonetici.post(`/api/adisyonlar/${id}/satirlar/${adisyon.satirlar[0].id}/ikram`, {
      miktar: 1,
      sebep: 'Daimi müşteri',
    });
    expect(r.adisyon.toplam).toBe(18000);
    expect(r.adisyon.satirlar.filter((s: any) => s.ikram)).toHaveLength(1);
  });

  it('tutar indirimi satırlara orantılı ve kuruşu kuruşuna dağıtılır', async () => {
    const { id } = await masaAc([
      { urun: 'Menemen', miktar: 1 },
      { urun: 'Çay', miktar: 3 },
    ]);
    // 220 + 75 = 295 TL; 10 TL indirim
    const r = await yonetici.post(`/api/adisyonlar/${id}/indirim`, { tutar: 1000, sebep: 'Gecikme' });
    expect(r.adisyon.toplam).toBe(28500);
    expect(r.adisyon.indirim).toBe(1000);
    const yuzde = await yonetici.post(`/api/adisyonlar/${id}/indirim`, { yuzde: 10, sebep: 'Personel' });
    expect(yuzde.adisyon.toplam).toBe(29500 - 2950);
    const kaldir = await yonetici.post(`/api/adisyonlar/${id}/indirim`, { yuzde: 0, sebep: 'Düzeltme' });
    expect(kaldir.adisyon.toplam).toBe(29500);
  });
});

describe('masa işlemleri', () => {
  it('adisyon boş masaya taşınır, dolu masaya taşınamaz', async () => {
    const a = await masaAc([{ urun: 'Çay', miktar: 1 }]);
    const b = await masaAc([{ urun: 'Çay', miktar: 1 }]);
    const h = await garson.dene('POST', `/api/adisyonlar/${a.id}/tasi`, { masa_id: b.masa });
    expect(h.durum).toBe(409);
    const bos = yeniMasa();
    const r = await garson.post(`/api/adisyonlar/${a.id}/tasi`, { masa_id: bos });
    expect(r.adisyon.masa_id).toBe(bos);
  });

  it('ürün aktarımı hedef masada adisyon açar; kaynak boşalırsa kapanır', async () => {
    const a = await masaAc([{ urun: 'Çay', miktar: 4 }]);
    const hedef = yeniMasa();
    const r = await garson.post(`/api/adisyonlar/${a.id}/aktar`, {
      hedef_masa_id: hedef,
      satirlar: [{ satir_id: a.adisyon.satirlar[0].id, miktar: 1 }],
    });
    expect(r.adisyon.toplam).toBe(7500);
    const salon = await garson.get('/api/salon');
    const hedefMasa = salon.bolgeler.flatMap((b: any) => b.masalar).find((m: any) => m.id === hedef);
    expect(hedefMasa.adisyon.toplam).toBe(2500);

    const kalan = r.adisyon.satirlar.find((s: any) => !s.iptal);
    const r2 = await garson.post(`/api/adisyonlar/${a.id}/aktar`, {
      hedef_masa_id: hedef,
      satirlar: [{ satir_id: kalan.id }],
    });
    expect(r2.adisyon.durum).toBe('iptal');
    const d = await garson.get(`/api/adisyonlar/${hedefMasa.adisyon.id}`);
    expect(d.toplam).toBe(10000);
  });

  it('birleştirmede satırlar ve ödemeler hedefe geçer', async () => {
    const a = await masaAc([{ urun: 'Ayran', miktar: 2 }]);
    const b = await masaAc([{ urun: 'Gözleme', miktar: 1 }]);
    await kasa.post(`/api/adisyonlar/${a.id}/odemeler`, { yontem: 'kart', tutar: 3000 });
    const r = await garson.post(`/api/adisyonlar/${a.id}/birlestir`, { hedef_adisyon_id: b.id });
    expect(r.adisyon.id).toBe(b.id);
    expect(r.adisyon.toplam).toBe(30000);
    expect(r.adisyon.odenen).toBe(3000);
    const eski = await garson.get(`/api/adisyonlar/${a.id}`);
    expect(eski.durum).toBe('birlestirildi');
  });
});

describe('ödeme', () => {
  it('parçalı ödeme: kart + nakit (para üstüyle), tam ödenince kapanır', async () => {
    const { id } = await masaAc([{ urun: 'Serpme Kahvaltı (Kişi)', miktar: 2 }]);
    const k = await kasa.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'kart', tutar: 60000 });
    expect(k.kapandi).toBe(false);
    expect(k.adisyon.kalan).toBe(50000);
    const n = await kasa.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'nakit', alinan: 60000 });
    expect(n.kapandi).toBe(true);
    expect(n.para_ustu).toBe(10000);
    expect(n.adisyon.durum).toBe('kapali');
    const fazla = await kasa.dene('POST', `/api/adisyonlar/${id}/odemeler`, { yontem: 'kart' });
    expect(fazla.durum).toBe(409);
  });

  it('ürün bazında hesap bölme: seçilen ürünler ödenmiş işaretlenir ve tekrar ödenemez', async () => {
    const { id, adisyon } = await masaAc([
      { urun: 'Menemen', miktar: 2 },
      { urun: 'Çay', miktar: 2 },
    ]);
    const menemen = adisyon.satirlar.find((s: any) => s.urun_adi === 'Menemen');
    const r = await garson.post(`/api/adisyonlar/${id}/odemeler`, {
      yontem: 'kart',
      satirlar: [{ satir_id: menemen.id, miktar: 1 }],
    });
    expect(r.adisyon.odenen).toBe(22000);
    const odenen = r.adisyon.satirlar.find((s: any) => s.odendi);
    expect(odenen.miktar).toBe(1);
    const tekrar = await garson.dene('POST', `/api/adisyonlar/${id}/odemeler`, {
      yontem: 'kart',
      satirlar: [{ satir_id: odenen.id }],
    });
    expect(tekrar.durum).toBe(409);
    // ödenmiş ürün iptal edilemez
    const iptal = await yonetici.dene('POST', `/api/adisyonlar/${id}/satirlar/${odenen.id}/iptal`, { sebep: 'x' });
    expect(iptal.durum).toBe(409);
  });

  it('ödeme sonrası hesap, ödenen tutarın altına düşürülemez', async () => {
    const { id, adisyon } = await masaAc([{ urun: 'Menemen', miktar: 1 }]);
    await kasa.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'nakit', tutar: 20000 });
    const h = await yonetici.dene('POST', `/api/adisyonlar/${id}/satirlar/${adisyon.satirlar[0].id}/ikram`, { sebep: 'x' });
    expect(h.durum).toBe(409);
  });

  it('ödeme iptali kapanmış hesabı yeniden açar ve yetki ister', async () => {
    const { id } = await masaAc([{ urun: 'Çay', miktar: 1 }]);
    const r = await garson.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'nakit' });
    expect(r.adisyon.durum).toBe('kapali');
    const odemeId = r.odeme_id;
    const h = await garson.dene('POST', `/api/adisyonlar/${id}/odemeler/${odemeId}/iptal`, { sebep: 'Yanlış yöntem' });
    expect(h.govde.kod).toBe('ONAY_GEREKLI');
    const i = await yonetici.post(`/api/adisyonlar/${id}/odemeler/${odemeId}/iptal`, { sebep: 'Yanlış yöntem' });
    expect(i.adisyon.durum).toBe('acik');
    expect(i.adisyon.kalan).toBe(2500);
    await garson.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'kart' });
  });

  it('tamamı ikram edilen hesap ödemesiz kapatılır; boş adisyon iptal olur', async () => {
    const { id, adisyon } = await masaAc([{ urun: 'Çay', miktar: 1 }]);
    await yonetici.post(`/api/adisyonlar/${id}/satirlar/${adisyon.satirlar[0].id}/ikram`, { sebep: 'İkram' });
    const r = await garson.post(`/api/adisyonlar/${id}/kapat`);
    expect(r.adisyon.durum).toBe('kapali');

    const bos = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: yeniMasa() });
    const r2 = await garson.post(`/api/adisyonlar/${bos.adisyon.id}/kapat`);
    expect(r2.adisyon.durum).toBe('iptal');
  });

  it('gel-al satışta ödeme alınırken ürünler otomatik gönderilir', async () => {
    const r = await kasa.post('/api/adisyonlar', { tur: 'gel_al' });
    await kasa.post(`/api/adisyonlar/${r.adisyon.id}/satirlar`, {
      kalemler: [{ urun_id: o.veri.urunler['Americano'], miktar: 1 }],
    });
    o.yazici.fisler = [];
    const o2 = await kasa.post(`/api/adisyonlar/${r.adisyon.id}/odemeler`, { yontem: 'kart' });
    expect(o2.kapandi).toBe(true);
    expect(o.yazici.fisler.map((f) => f.istasyon_adi)).toEqual(['Bar']);
    expect(o2.adisyon.satirlar[0].gonderildi).toBe(true);
  });
});

describe('değiştirilemez kayıt', () => {
  it('sipariş olayları güncellenemez ve silinemez', async () => {
    await expect(o.db.query(`UPDATE siparis_olaylari SET sebep = 'x'`)).rejects.toThrow(/değiştirilemez/);
    await expect(o.db.query(`DELETE FROM siparis_olaylari`)).rejects.toThrow(/değiştirilemez/);
    await expect(o.db.query(`DELETE FROM denetim_gunlugu`)).rejects.toThrow(/değiştirilemez/);
  });
});

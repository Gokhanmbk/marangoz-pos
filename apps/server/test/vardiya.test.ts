import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ortamKur, ortamKapat, type Istemci, type Ortam } from './yardimci';

let o: Ortam;
let kasa: Istemci;
let garson: Istemci;

beforeAll(async () => {
  o = await ortamKur();
  kasa = await o.giris('kasiyer');
  garson = await o.giris('garson1');
});
afterAll(() => ortamKapat(o));

describe('vardiya ve kasa', () => {
  it('vardiya açılmadan ödeme alınamaz; garson vardiya açamaz', async () => {
    const a = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: o.veri.masalar[0] });
    await garson.post(`/api/adisyonlar/${a.adisyon.id}/satirlar`, { kalemler: [{ urun_id: o.veri.urunler['Çay'], miktar: 2 }] });
    const h = await garson.dene('POST', `/api/adisyonlar/${a.adisyon.id}/odemeler`, { yontem: 'nakit' });
    expect(h.durum).toBe(409);
    const v = await garson.dene('POST', '/api/vardiya/ac', { acilis_nakdi: 0 });
    expect(v.durum).toBe(403);
  });

  it('gün sonu: beklenen nakit, fark ve rapor doğru hesaplanır', async () => {
    const { id: vardiyaId } = await kasa.post('/api/vardiya/ac', { acilis_nakdi: 100000 });
    const ikinci = await kasa.dene('POST', '/api/vardiya/ac', { acilis_nakdi: 0 });
    expect(ikinci.durum).toBe(409);

    // Vardiyadan önce açılan masa bu vardiyaya bağlandı
    const salon = await kasa.get('/api/salon');
    const acik = salon.bolgeler[0].masalar[0].adisyon;
    await kasa.post(`/api/adisyonlar/${acik.id}/odemeler`, { yontem: 'nakit', alinan: 10000 }); // 50 TL

    const b = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: o.veri.masalar[1] });
    await garson.post(`/api/adisyonlar/${b.adisyon.id}/satirlar`, {
      gonder: true,
      kalemler: [{ urun_id: o.veri.urunler['Menemen'], miktar: 1 }],
    });

    const kapatilamaz = await kasa.dene('POST', '/api/vardiya/kapat', { sayilan_nakit: 0 });
    expect(kapatilamaz.durum).toBe(409);
    await kasa.post(`/api/adisyonlar/${b.adisyon.id}/odemeler`, { yontem: 'kart' }); // 220 TL

    await kasa.post('/api/vardiya/kasa-hareketi', { tur: 'masraf', tutar: 3000, aciklama: 'Ekmek' });

    const rapor = await kasa.get(`/api/vardiya/${vardiyaId}/rapor`);
    expect(rapor.ciro).toBe(27000);
    expect(rapor.adisyon_sayisi).toBe(2);
    expect(rapor.beklenen_nakit).toBe(100000 + 5000 - 3000);
    expect(rapor.odeme_dokumu).toEqual(
      expect.arrayContaining([
        { yontem: 'kart', tutar: 22000, adet: 1 },
        { yontem: 'nakit', tutar: 5000, adet: 1 },
      ]),
    );
    expect(rapor.en_cok_satanlar[0]).toEqual({ urun_adi: 'Çay', miktar: 2, tutar: 5000 });

    const kapat = await kasa.post('/api/vardiya/kapat', { sayilan_nakit: 101500 });
    expect(kapat.fark).toBe(-500);
    const aktif = await kasa.get('/api/vardiya/aktif');
    expect(aktif.vardiya).toBeNull();
  });
});

describe('yönetim', () => {
  it('fiyat değişikliği eski satırları etkilemez ve denetime yazılır', async () => {
    const yonetici = await o.giris('yonetici');
    await kasa.post('/api/vardiya/ac', { acilis_nakdi: 0 });
    const a = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: o.veri.masalar[2] });
    await garson.post(`/api/adisyonlar/${a.adisyon.id}/satirlar`, { kalemler: [{ urun_id: o.veri.urunler['Ayran'], miktar: 1 }] });
    await yonetici.patch(`/api/yonetim/urunler/${o.veri.urunler['Ayran']}`, { fiyat: 6000 });
    const d = await garson.get(`/api/adisyonlar/${a.adisyon.id}`);
    expect(d.toplam).toBe(5000);
    const r = await o.db.query(`SELECT eski, yeni FROM denetim_gunlugu WHERE tablo = 'urunler' AND islem = 'guncellendi'`);
    expect(r.rows[0]).toEqual({ eski: { fiyat: 5000 }, yeni: { fiyat: 6000 } });
    const yetkisiz = await garson.dene('PATCH', `/api/yonetim/urunler/${o.veri.urunler['Ayran']}`, { fiyat: 1 });
    expect(yetkisiz.durum).toBe(403);
  });

  it('pasife alınan personelin oturumu kapanır', async () => {
    const yonetici = await o.giris('yonetici');
    const g2 = await o.giris('garson2');
    await yonetici.patch(`/api/yonetim/personel/${o.veri.personel.garson2.id}`, { aktif: false });
    const r = await g2.dene('GET', '/api/salon');
    expect(r.durum).toBe(401);
  });
});

describe('salon yönetimi', () => {
  it('bölge eklenir, toplu masa eklenir, aynı ad reddedilir, dolu bölge silinemez', async () => {
    const yonetici = await o.giris('yonetici');
    const { id: bolgeId } = await yonetici.post('/api/yonetim/bolgeler', { ad: 'Teras', sira: 5 });
    const { idler } = await yonetici.post('/api/yonetim/masalar/toplu', {
      bolge_id: bolgeId,
      onek: 'T',
      baslangic: 1,
      adet: 40,
      kapasite: 4,
      sekil: 'kare',
    });
    expect(idler).toHaveLength(40);
    const salon = await yonetici.get('/api/salon');
    const teras = salon.bolgeler.find((b: any) => b.id === bolgeId);
    expect(teras.masalar.map((m: any) => m.ad).slice(0, 3)).toEqual(['T1', 'T2', 'T3']);
    // masalar üst üste binmez
    const konumlar = new Set(teras.masalar.map((m: any) => `${m.x},${m.y}`));
    expect(konumlar.size).toBe(40);

    const tekrar = await yonetici.dene('POST', '/api/yonetim/masalar/toplu', {
      bolge_id: bolgeId, onek: 'T', baslangic: 40, adet: 2, kapasite: 4, sekil: 'kare',
    });
    expect(tekrar.durum).toBe(400);
    expect(tekrar.govde.hata).toContain('T40');

    const sil = await yonetici.dene('DELETE', `/api/yonetim/bolgeler/${bolgeId}`);
    expect(sil.durum).toBe(400);
    await yonetici.patch(`/api/yonetim/bolgeler/${bolgeId}`, { ad: 'Üst Teras' });
    const { id: bos } = await yonetici.post('/api/yonetim/bolgeler', { ad: 'Geçici', sira: 9 });
    const sil2 = await yonetici.dene('DELETE', `/api/yonetim/bolgeler/${bos}`);
    expect(sil2.durum).toBe(200);
  });
});

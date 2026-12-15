import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ortamKur, ortamKapat, type Istemci, type Ortam } from './yardimci';

let o: Ortam;
let garson: Istemci;
let kasa: Istemci;
let barIp: string;

beforeAll(async () => {
  o = await ortamKur();
  garson = await o.giris('garson1');
  kasa = await o.giris('kasiyer');
  await kasa.post('/api/vardiya/ac', { acilis_nakdi: 0 });
  barIp = (await o.db.query(`SELECT yazici_ip FROM istasyonlar WHERE id = $1`, [o.veri.istasyonlar.bar])).rows[0].yazici_ip;
});
afterAll(() => ortamKapat(o));
beforeEach(() => {
  o.yazici.fisler = [];
  o.yazici.kapali.clear();
});

let masaSirasi = 0;
async function masaAc() {
  const r = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: o.veri.masalar[masaSirasi++] });
  return r.adisyon.id as string;
}
const siparis = (id: string, urun: string, miktar = 1, basliklar?: Record<string, string>) =>
  garson.post(`/api/adisyonlar/${id}/satirlar`, { gonder: true, kalemler: [{ urun_id: o.veri.urunler[urun], miktar }] }, basliklar);

describe('yazıcı arızası', () => {
  it('yazıcı kapalıyken fiş kaybolmaz, sırada bekler; yazıcı açılınca sırasıyla basılır', async () => {
    o.yazici.kapali.add(barIp);
    const a = await masaAc();
    const r1 = await siparis(a, 'Latte');
    expect(r1.yazdirma_hatalari).toEqual([expect.stringContaining('Bar')]);
    const b = await masaAc();
    await siparis(b, 'Ayran');
    await siparis(a, 'Çay'); // çay ocağı sağlam: beklemeden basılır

    expect(o.yazici.fisler.map((f) => f.istasyon_adi)).toEqual(['Çay Ocağı']);
    const durum = await kasa.get('/api/yazdirma/durum');
    expect(durum.bekleyen).toBe(2);
    expect(durum.istasyonlar[0]).toMatchObject({ istasyon_adi: 'Bar', bekleyen: 2 });

    // Sipariş yine de alındı ve mutfak ekranında görünüyor
    const ekran = await kasa.get(`/api/mutfak/${o.veri.istasyonlar.bar}`);
    expect(JSON.stringify(ekran)).toContain('Latte');

    o.yazici.kapali.clear();
    await kasa.post('/api/yazdirma/dene');
    const bar = o.yazici.fisler.filter((f) => f.istasyon_adi === 'Bar');
    expect(bar.map((f) => f.satirlar[0].urun_adi)).toEqual(['Latte', 'Ayran']);
    expect((await kasa.get('/api/yazdirma/durum')).bekleyen).toBe(0);
  });

  it('arızası bilinen yazıcıya giden yeni fişte de garson uyarılır ve kuyruk sayısı tüm cihazlarda tazelenir', async () => {
    o.yazici.kapali.add(barIp);
    const a = await masaAc();
    await siparis(a, 'Latte'); // arıza burada fark edilir
    const yayin = (o.app as any).bag.yayin;
    const olaylar: string[] = [];
    const asil = yayin.gonder.bind(yayin);
    yayin.gonder = (...l: { tip: string }[]) => {
      olaylar.push(...l.map((x) => x.tip));
      return asil(...l);
    };
    try {
      const r = await siparis(a, 'Ayran');
      expect(r.yazdirma_hatalari).toEqual([expect.stringContaining('Bar')]);
      expect(olaylar).toContain('yazdirma');
    } finally {
      yayin.gonder = asil;
      o.yazici.kapali.clear();
      await kasa.post('/api/yazdirma/dene');
    }
  });

  it('asıl yazıcı kapalıysa yedek yazıcıya basılır', async () => {
    await o.db.query(`UPDATE istasyonlar SET yedek_yazici_ip = '10.0.0.99' WHERE id = $1`, [o.veri.istasyonlar.bar]);
    o.yazici.kapali.add(barIp);
    const a = await masaAc();
    const r = await siparis(a, 'Americano');
    expect(r.yazdirma_hatalari).toEqual([]);
    expect(o.yazici.fisler).toHaveLength(1);
    expect(o.yazici.fisler[0].basilan_ip).toBe('10.0.0.99');
    await o.db.query(`UPDATE istasyonlar SET yedek_yazici_ip = NULL WHERE id = $1`, [o.veri.istasyonlar.bar]);
  });

  it('uzun süre basılamayan fişler kasadan iptal edilebilir; garson bunu yapamaz', async () => {
    o.yazici.kapali.add(barIp);
    const a = await masaAc();
    await siparis(a, 'Ayran');
    const yasak = await garson.dene('POST', `/api/yazdirma/${o.veri.istasyonlar.bar}/iptal`);
    expect(yasak.durum).toBe(403);
    const r = await kasa.post(`/api/yazdirma/${o.veri.istasyonlar.bar}/iptal`);
    expect(r.iptal_edilen).toBe(1);
    o.yazici.kapali.clear();
    await kasa.post('/api/yazdirma/dene');
    expect(o.yazici.fisler).toHaveLength(0);
  });
});

describe('tekrar gelen istek', () => {
  it('aynı sipariş isteği iki kez gelirse ürün ve fiş bir kez eklenir', async () => {
    const a = await masaAc();
    const h = { 'x-istek-id': randomUUID() };
    const r1 = await siparis(a, 'Latte', 2, h);
    const r2 = await siparis(a, 'Latte', 2, h);
    expect(r1.tekrar).toBe(false);
    expect(r2.tekrar).toBe(true);
    expect(r2.adisyon.satirlar).toHaveLength(1);
    expect(r2.adisyon.toplam).toBe(r1.adisyon.toplam);
    expect(o.yazici.fisler).toHaveLength(1);

    // Farklı istek kimliğiyle aynı ürün bilinçli olarak tekrar eklenebilir
    const r3 = await siparis(a, 'Latte', 1, { 'x-istek-id': randomUUID() });
    expect(r3.adisyon.satirlar).toHaveLength(2);
  });

  it('aynı ödeme isteği iki kez gelirse tek ödeme kaydedilir', async () => {
    const a = await masaAc();
    await siparis(a, 'Ayran', 2);
    const h = { 'x-istek-id': randomUUID() };
    await kasa.post(`/api/adisyonlar/${a}/odemeler`, { yontem: 'kart', tutar: 5000 }, h);
    const r = await kasa.post(`/api/adisyonlar/${a}/odemeler`, { yontem: 'kart', tutar: 5000 }, h);
    expect(r.adisyon.odemeler).toHaveLength(1);
    expect(r.adisyon.kalan).toBe(5000);
  });

  it('başarısız istek kayıt bırakmaz; aynı kimlikle yeniden denenebilir', async () => {
    const a = await masaAc();
    await siparis(a, 'Ayran');
    const h = { 'x-istek-id': randomUUID() };
    const fazla = await kasa.dene('POST', `/api/adisyonlar/${a}/odemeler`, { yontem: 'kart', tutar: 999999 }, h);
    expect(fazla.durum).toBeGreaterThanOrEqual(400);
    const r = await kasa.post(`/api/adisyonlar/${a}/odemeler`, { yontem: 'kart', tutar: 5000 }, h);
    expect(r.tekrar).toBe(false);
    expect(r.adisyon.kalan).toBe(0);
  });
});

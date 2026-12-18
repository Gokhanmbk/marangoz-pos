import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SimulatorOkc } from '../src/okc';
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
  await kasa.post('/api/vardiya/ac', { acilis_nakdi: 0 });
});
afterAll(() => ortamKapat(o));

let masaSirasi = 0;
async function masaAc(kalemler: { urun: string; miktar: number }[]) {
  const r = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: o.veri.masalar[masaSirasi++], kisi_sayisi: 2 });
  const id = r.adisyon.id as string;
  await garson.post(`/api/adisyonlar/${id}/satirlar`, {
    gonder: true,
    kalemler: kalemler.map((k) => ({ urun_id: o.veri.urunler[k.urun], miktar: k.miktar })),
  });
  return id;
}

describe('yazar kasa POS tanımlanmadan', () => {
  it('ödeme eskisi gibi cihazsız alınır (kurulum öncesi)', async () => {
    const id = await masaAc([{ urun: 'Çay', miktar: 1 }]);
    const r = await kasa.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'nakit' });
    expect(r.kapandi).toBe(true);
    const d = await kasa.get(`/api/adisyonlar/${id}`);
    expect(d.odemeler[0].okc_fis_no).toBeNull();
  });
});

describe('yazar kasa POS ile ödeme', () => {
  let garanti: string;
  let deniz: string;

  it('yalnızca yönetici cihaz tanımlar', async () => {
    const h = await kasa.dene('POST', '/api/yonetim/okc-cihazlari', { ad: 'X', banka: null, sicil_no: null, ip: null, port: null, surucu: 'simulator' });
    expect(h.durum).toBe(403);
    garanti = (
      await yonetici.post('/api/yonetim/okc-cihazlari', {
        ad: 'Garanti POS', banka: 'Garanti BBVA', sicil_no: 'JH0000001', ip: '192.168.1.51', port: 7500, surucu: 'simulator', sira: 1,
      })
    ).id;
    deniz = (
      await yonetici.post('/api/yonetim/okc-cihazlari', {
        ad: 'DenizBank POS', banka: 'DenizBank', sicil_no: 'JH0000002', ip: '192.168.1.52', port: 7500, surucu: 'simulator', sira: 2,
      })
    ).id;
    const liste = await garson.get('/api/okc-cihazlari');
    expect(liste.map((c: { ad: string }) => c.ad)).toEqual(['Garanti POS', 'DenizBank POS']);
    expect(liste[0].kdv_departmanlari).toEqual({ '0': 1, '1': 2, '10': 3, '20': 4 });
  });

  it('nakit, kart ve yemek kartında cihaz seçimi zorunlu; havalede değil', async () => {
    const id = await masaAc([{ urun: 'Çay', miktar: 2 }]);
    const h = await kasa.dene('POST', `/api/adisyonlar/${id}/odemeler`, { yontem: 'kart' });
    expect(h.durum).toBe(400);
    expect(h.govde.hata).toMatch(/Yazar kasa POS seçilmeli/);
    const r = await kasa.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'havale' });
    expect(r.kapandi).toBe(true);
  });

  it('parçalı ödemede her parça seçilen cihaza gider; fiş, Z no ve onay kodu kaydedilir', async () => {
    const id = await masaAc([{ urun: 'Çay', miktar: 2 }, { urun: 'Menemen', miktar: 1 }]);
    const toplam = (await kasa.get(`/api/adisyonlar/${id}`)).toplam;
    const k = await garson.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'kart', tutar: 1000, okc_cihaz_id: garanti });
    expect(k.kapandi).toBe(false);
    const n = await garson.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'nakit', okc_cihaz_id: deniz, alinan: toplam });
    expect(n.kapandi).toBe(true);

    const d = await kasa.get(`/api/adisyonlar/${id}`);
    expect(d.odemeler.map((x: any) => [x.okc_cihaz_adi, x.okc_fis_no, x.z_no])).toEqual([
      ['Garanti POS', '0001', '0001'],
      ['DenizBank POS', '0001', '0001'],
    ]);
    const kayit = await o.db.query(
      `SELECT okc_cihaz_sicil, banka_onay_kodu, yontem FROM odemeler WHERE adisyon_id = $1 ORDER BY created_at`,
      [id],
    );
    expect(kayit.rows).toEqual([
      { okc_cihaz_sicil: 'JH0000001', banka_onay_kodu: 'SIM000001', yontem: 'kart' },
      { okc_cihaz_sicil: 'JH0000002', banka_onay_kodu: null, yontem: 'nakit' },
    ]);

    // Cihaza giden istek: satırlar, departman (KDV %10 -> 3) ve son ödemede fişin kapanması
    const g = await o.db.query(
      `SELECT istek FROM okc_islemleri WHERE adisyon_id = $1 AND tur = 'satis' ORDER BY created_at`,
      [id],
    );
    expect(g.rows[0].istek.fisiKapat).toBe(false);
    expect(g.rows[1].istek.fisiKapat).toBe(true);
    expect(g.rows[1].istek.satirlar.map((s: any) => [s.ad, s.departman])).toEqual([
      ['Çay', 3],
      ['Menemen', 3],
    ]);
  });

  it('cihaz yanıt vermezse ödeme kaydedilmez, deneme günlüğe yazılır', async () => {
    const id = await masaAc([{ urun: 'Çay', miktar: 1 }]);
    const arizali = new SimulatorOkc();
    arizali.arizali = true;
    o.okc.ayarla(garanti, arizali);
    const h = await kasa.dene('POST', `/api/adisyonlar/${id}/odemeler`, { yontem: 'kart', okc_cihaz_id: garanti });
    expect(h.durum).toBe(502);
    expect(h.govde.kod).toBe('OKC_HATASI');
    expect(h.govde.hata).toMatch(/Garanti POS: Cihaz yanıt vermedi/);

    const d = await kasa.get(`/api/adisyonlar/${id}`);
    expect(d.odemeler).toHaveLength(0);
    expect(d.durum).toBe('acik');
    const g = await o.db.query(`SELECT basarili, hata FROM okc_islemleri WHERE adisyon_id = $1`, [id]);
    expect(g.rows).toEqual([{ basarili: false, hata: 'Cihaz yanıt vermedi (simülasyon)' }]);

    // Diğer cihazdan ödeme alınabilir
    o.okc.ayarla(garanti, new SimulatorOkc('0002'));
    const r = await kasa.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'kart', okc_cihaz_id: deniz });
    expect(r.kapandi).toBe(true);
  });

  it('pasif veya silinmiş cihaz seçilemez', async () => {
    await yonetici.patch(`/api/yonetim/okc-cihazlari/${garanti}`, { aktif: false });
    const id = await masaAc([{ urun: 'Çay', miktar: 1 }]);
    const h = await kasa.dene('POST', `/api/adisyonlar/${id}/odemeler`, { yontem: 'kart', okc_cihaz_id: garanti });
    expect(h.durum).toBe(404);
    expect((await garson.get('/api/okc-cihazlari')).map((c: { ad: string }) => c.ad)).toEqual(['DenizBank POS']);
    await yonetici.patch(`/api/yonetim/okc-cihazlari/${garanti}`, { aktif: true });
    await kasa.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'kart', okc_cihaz_id: garanti });
  });

  it('fişli ödeme iptal edilince cihazda da iptal edilir; cihaz iptal edemezse ödeme kalır', async () => {
    const id = await masaAc([{ urun: 'Menemen', miktar: 1 }]);
    const r = await kasa.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'kart', okc_cihaz_id: deniz });
    const odemeId = r.odeme_id;

    const arizali = new SimulatorOkc();
    arizali.arizali = true;
    o.okc.ayarla(deniz, arizali);
    const h = await yonetici.dene('POST', `/api/adisyonlar/${id}/odemeler/${odemeId}/iptal`, { sebep: 'Yanlış kart' });
    expect(h.durum).toBe(502);
    expect((await kasa.get(`/api/adisyonlar/${id}`)).odemeler[0].iptal).toBe(false);

    o.okc.ayarla(deniz, new SimulatorOkc());
    await yonetici.post(`/api/adisyonlar/${id}/odemeler/${odemeId}/iptal`, { sebep: 'Yanlış kart' });
    const d = await kasa.get(`/api/adisyonlar/${id}`);
    expect(d.odemeler[0].iptal).toBe(true);
    expect(d.durum).toBe('acik');
    const g = await o.db.query(
      `SELECT basarili FROM okc_islemleri WHERE odeme_id = $1 AND tur = 'iptal' ORDER BY created_at`,
      [odemeId],
    );
    expect(g.rows.map((x) => x.basarili)).toEqual([false, true]);
    await kasa.post(`/api/adisyonlar/${id}/odemeler`, { yontem: 'kart', okc_cihaz_id: deniz });
  });

  it('ÖKC işlem günlüğü değiştirilemez', async () => {
    await expect(o.db.query(`DELETE FROM okc_islemleri`)).rejects.toThrow(/değiştirilemez/);
  });

  it('vardiya raporu cihaz başına fiş sayısı, tutar ve Z numaralarını gösterir', async () => {
    const v = await kasa.get('/api/vardiya/aktif');
    const rapor = await kasa.get(`/api/vardiya/${v.vardiya.id}/rapor`);
    const deniz_ = rapor.okc_dokumu.find((x: { ad: string }) => x.ad === 'DenizBank POS');
    expect(deniz_.fis_sayisi).toBeGreaterThanOrEqual(3);
    expect(deniz_.z_nolari).toEqual(['0001']);
    expect(deniz_.nakit + deniz_.kart).toBe(deniz_.tutar);
  });
});

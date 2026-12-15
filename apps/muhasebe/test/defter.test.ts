import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { muhasebeKur, muhasebeKapat, type MuhasebeOrtami, type Istemci } from './yardimci';

let o: MuhasebeOrtami;
let y: Istemci;

beforeAll(async () => {
  o = await muhasebeKur();
  y = o.yonetici;
});
afterAll(() => muhasebeKapat(o));

const kiraFisi = (tutar = 2000000) => ({
  tarih: '2026-12-01',
  aciklama: 'Aralık kirası',
  belge_turu: 'Fatura',
  belge_no: 'KRA2026000012',
  satirlar: [
    { hesap_kodu: '770.01', borc: tutar, alacak: 0 },
    { hesap_kodu: '102.01', borc: 0, alacak: tutar },
  ],
});

describe('kurulum ve oturum', () => {
  it('ikinci kurulum reddedilir, yanlış şifreyle giriş yapılamaz', async () => {
    const r = await o.app.inject({ method: 'POST', url: '/api/kurulum', payload: { ad: 'X', kullanici_adi: 'xxx', sifre: '12345678' } });
    expect(r.statusCode).toBe(409);
    const g = await o.app.inject({ method: 'POST', url: '/api/oturum/giris', payload: { kullanici_adi: 'gokhan', sifre: 'yanlis-sifre' } });
    expect(g.statusCode).toBe(401);
    const yok = await o.app.inject({ method: 'GET', url: '/api/hesaplar' });
    expect(yok.statusCode).toBe(401);
  });

  it('mali müşavir yalnızca okur', async () => {
    await y.post('/api/kullanicilar', { ad: 'Müşavir', kullanici_adi: 'musavir', sifre: 'musavir123', rol: 'musavir' });
    const m = await o.giris('musavir', 'musavir123');
    expect((await m.get('/api/hesaplar')).length).toBeGreaterThan(50);
    expect((await m.dene('POST', '/api/fisler', kiraFisi())).durum).toBe(403);
    expect((await m.dene('GET', '/api/kullanicilar')).durum).toBe(403);
  });

  it('son yönetici pasif yapılamaz', async () => {
    const ben = await y.get('/api/oturum/ben');
    expect((await y.dene('PATCH', `/api/kullanicilar/${ben.id}`, { aktif: false })).durum).toBe(409);
  });
});

describe('hesap planı', () => {
  it('Tekdüzen hesapları yüklü; ana hesaba kayıt yapılamaz', async () => {
    const h = await y.get('/api/hesaplar');
    const kasa = h.find((x: any) => x.kod === '100');
    expect(kasa.kayit_yapilabilir).toBe(false);
    expect(h.find((x: any) => x.kod === '100.01').kayit_yapilabilir).toBe(true);
    const r = await y.dene('POST', '/api/fisler', { ...kiraFisi(), satirlar: [{ hesap_kodu: '770', borc: 100, alacak: 0 }, { hesap_kodu: '100.01', borc: 0, alacak: 100 }] });
    expect(r.durum).toBe(400);
    expect(r.govde.hata).toContain('ana hesap');
  });

  it('alt hesap sıradaki numarayla açılır', async () => {
    const yeni = await y.post('/api/hesaplar', { ust_kod: '770', ad: 'Müzik Lisans Giderleri' });
    expect(yeni.kod).toBe('770.13');
    expect(yeni.tur).toBe('gider');
  });
});

describe('yevmiye fişleri', () => {
  it('dengesiz fiş kaydedilmez; bir satırda hem borç hem alacak olamaz', async () => {
    const r = await y.dene('POST', '/api/fisler', { ...kiraFisi(), satirlar: [{ hesap_kodu: '770.01', borc: 100, alacak: 0 }, { hesap_kodu: '102.01', borc: 0, alacak: 90 }] });
    expect(r.durum).toBe(400);
    expect(r.govde.hata).toContain('dengesiz');
    const r2 = await y.dene('POST', '/api/fisler', { ...kiraFisi(), satirlar: [{ hesap_kodu: '770.01', borc: 100, alacak: 100 }, { hesap_kodu: '102.01', borc: 0, alacak: 0 }] });
    expect(r2.durum).toBe(400);
  });

  it('taslak deftere girmez; onaylanınca yevmiye no alır ve mizana girer', async () => {
    const f = await y.post('/api/fisler', kiraFisi());
    expect(f.durum).toBe('taslak');
    expect(f.yevmiye_no).toBeNull();
    let m = await y.get('/api/raporlar/mizan?bas=2026-01-01&bit=2026-12-31');
    expect(m.satirlar.find((s: any) => s.kod === '770.01')).toBeUndefined();

    // taslak düzeltilebilir
    const d = await y.put(`/api/fisler/${f.id}`, kiraFisi(2500000));
    expect(d.borc_toplami).toBe(2500000);

    const o1 = await y.post(`/api/fisler/${f.id}/onayla`);
    expect(o1.durum).toBe('onayli');
    expect(o1.yevmiye_no).toBe(1);
    m = await y.get('/api/raporlar/mizan?bas=2026-01-01&bit=2026-12-31');
    expect(m.satirlar.find((s: any) => s.kod === '770.01')).toMatchObject({ borc: 2500000, borc_bakiye: 2500000 });
    expect(m.satirlar.find((s: any) => s.kod === '770')).toMatchObject({ seviye: 0, borc: 2500000 });
    expect(m.toplam.borc).toBe(m.toplam.alacak);
    expect(m.toplam.borc_bakiye).toBe(m.toplam.alacak_bakiye);
  });

  it('onaylı fiş değiştirilemez, veritabanında da kilitli', async () => {
    const { fisler } = await y.get('/api/fisler?durum=onayli');
    const id = fisler[0].id;
    expect((await y.dene('PUT', `/api/fisler/${id}`, kiraFisi(1))).durum).toBe(409);
    await expect(o.db.query(`UPDATE fis_satirlari SET borc = 1 WHERE fis_id = $1`, [id])).rejects.toThrow(/değiştirilemez/);
    await expect(o.db.query(`DELETE FROM fisler WHERE id = $1`, [id])).rejects.toThrow(/silinemez/);
  });

  it('ters kayıt taslak olarak hazırlanır, onaylanınca bakiyeyi sıfırlar; ikincisi yapılamaz', async () => {
    const { fisler } = await y.get('/api/fisler?durum=onayli');
    const asil = fisler[0];
    const ters = await y.post(`/api/fisler/${asil.id}/ters-kayit`, { tarih: '2026-12-02' });
    expect(ters.durum).toBe('taslak');
    expect(ters.satirlar[0]).toMatchObject({ hesap_kodu: '770.01', borc: 0, alacak: 2500000 });
    expect((await y.dene('POST', `/api/fisler/${asil.id}/ters-kayit`)).durum).toBe(409);
    await y.post(`/api/fisler/${ters.id}/onayla`);
    const e = await y.get('/api/raporlar/ekstre?kod=770&bas=2026-12-01&bit=2026-12-31');
    expect(e.satirlar).toHaveLength(2);
    expect(e.bakiye).toBe(0);
  });

  it('reddedilen fiş sebep ister ve bir daha onaylanamaz', async () => {
    const f = await y.post('/api/fisler', kiraFisi());
    expect((await y.dene('POST', `/api/fisler/${f.id}/reddet`, { sebep: ' ' })).durum).toBe(400);
    await y.post(`/api/fisler/${f.id}/reddet`, { sebep: 'Mükerrer' });
    expect((await y.dene('POST', `/api/fisler/${f.id}/onayla`)).durum).toBe(409);
    const gecmis = await y.get(`/api/fisler/${f.id}/gecmis`);
    expect(gecmis.map((g: any) => g.islem)).toEqual(['taslak_olusturuldu', 'reddedildi']);
  });
});

describe('cari, gelir tablosu ve KDV', () => {
  it('tedarikçi faturası ve ödemesi cari bakiyesine yansır', async () => {
    const cari = await y.post('/api/cariler', { tur: 'tedarikci', unvan: 'Süt A.Ş.', vkn_tckn: '1234567890', vade_gun: 30 });
    expect(cari.varsayilan_hesap).toBe('320.01');
    expect((await y.dene('POST', '/api/cariler', { tur: 'tedarikci', unvan: 'Kopya', vkn_tckn: '1234567890' })).durum).toBe(409);
    // 1.000 TL + %1 KDV süt alımı, sonra bankadan 600 TL ödeme
    const fatura = await y.post('/api/fisler', {
      tarih: '2026-12-05',
      aciklama: 'Süt alımı',
      belge_no: 'SUT2026000099',
      satirlar: [
        { hesap_kodu: '710', borc: 100000, alacak: 0 },
        { hesap_kodu: '191.01', borc: 1000, alacak: 0 },
        { hesap_kodu: '320.01', cari_id: cari.id, borc: 0, alacak: 101000 },
      ],
    });
    const odeme = await y.post('/api/fisler', {
      tarih: '2026-12-10',
      aciklama: 'Süt A.Ş. ödeme',
      satirlar: [
        { hesap_kodu: '320.01', cari_id: cari.id, borc: 60000, alacak: 0 },
        { hesap_kodu: '102.02', borc: 0, alacak: 60000 },
      ],
    });
    const toplu = await y.post('/api/fisler/toplu-onay', { idler: [fatura.id, odeme.id] });
    expect(toplu.every((x: any) => x.yevmiye_no > 0)).toBe(true);
    const cariler = await y.get('/api/cariler?tur=tedarikci');
    expect(cariler[0].bakiye).toBe(-41000); // 410 TL borcumuz var (alacak bakiye)
    const e = await y.get(`/api/cariler/${cari.id}/ekstre?bas=2026-12-01&bit=2026-12-31`);
    expect(e.satirlar.map((x: any) => x.bakiye)).toEqual([-101000, -41000]);
    const ara = await y.get('/api/fisler?arama=SUT2026');
    expect(ara.toplam).toBe(1);
  });

  it('satış ve gider gelir tablosu ile KDV özetine yansır', async () => {
    const satis = await y.post('/api/fisler', {
      tarih: '2026-12-11',
      aciklama: 'Elle satış',
      satirlar: [
        { hesap_kodu: '100.01', borc: 110000, alacak: 0 },
        { hesap_kodu: '600.10', borc: 0, alacak: 100000 },
        { hesap_kodu: '391.10', borc: 0, alacak: 10000 },
      ],
    });
    await y.post(`/api/fisler/${satis.id}/onayla`);
    const gt = await y.get('/api/raporlar/gelir-tablosu?bas=2026-12-01&bit=2026-12-31');
    expect(gt.gelir_toplami).toBe(100000);
    // kira (ters kaydıyla sıfır) + süt 1.000 TL
    expect(gt.giderler.find((x: any) => x.kod === '710').tutar).toBe(100000);
    expect(gt.sonuc).toBe(0);
    const kdv = await y.get('/api/raporlar/kdv?donem=2026-12');
    expect(kdv.hesaplanan).toEqual([{ oran: 10, matrah: 100000, kdv: 10000 }]);
    expect(kdv.indirilecek).toEqual([{ oran: 1, matrah: 100000, kdv: 1000 }]);
    expect(kdv.fark).toBe(9000);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// POS'un kendi test ortamı: gerçek POS şeması, örnek menü ve API üzerinden satış
import { ortamKur, ortamKapat, type Ortam, type Istemci as PosIstemci } from '../../server/test/yardimci';
import { muhasebeKur, muhasebeKapat, type MuhasebeOrtami, type Istemci } from './yardimci';
import { SahteModel } from './sahte-model';

let pos: Ortam;
let kasa: PosIstemci;
let o: MuhasebeOrtami;
let y: Istemci;
const model = new SahteModel();

beforeAll(async () => {
  pos = await ortamKur();
  kasa = await pos.giris('kasiyer');
  o = await muhasebeKur(pos.db, model);
  y = o.yonetici;
});
afterAll(async () => {
  await muhasebeKapat(o);
  await ortamKapat(pos);
});

/** POS'ta bir vardiya: 2 çay nakit (50 TL), 1 menemen kartla (220 TL), 30 TL masraf, sayımda 5 TL eksik */
async function vardiyaYap(): Promise<string> {
  const { id } = await kasa.post('/api/vardiya/ac', { acilis_nakdi: 100000 });
  const a = await kasa.post('/api/adisyonlar', { tur: 'masa', masa_id: pos.veri.masalar[0] });
  await kasa.post(`/api/adisyonlar/${a.adisyon.id}/satirlar`, { kalemler: [{ urun_id: pos.veri.urunler['Çay'], miktar: 2 }] });
  await kasa.post(`/api/adisyonlar/${a.adisyon.id}/odemeler`, { yontem: 'nakit' });
  const b = await kasa.post('/api/adisyonlar', { tur: 'masa', masa_id: pos.veri.masalar[1] });
  await kasa.post(`/api/adisyonlar/${b.adisyon.id}/satirlar`, { kalemler: [{ urun_id: pos.veri.urunler['Menemen'], miktar: 1 }] });
  await kasa.post(`/api/adisyonlar/${b.adisyon.id}/odemeler`, { yontem: 'kart' });
  await kasa.post('/api/vardiya/kasa-hareketi', { tur: 'masraf', tutar: 3000, aciklama: 'Ekmek', belge_no: 'F-12' });
  await kasa.post('/api/vardiya/kapat', { sayilan_nakit: 100000 + 5000 - 3000 - 500 });
  return id;
}

describe('POS gün sonu aktarımı', () => {
  it('açık vardiya aktarılamaz; kapanan vardiya listede aktarılmamış görünür', async () => {
    const { id } = await kasa.post('/api/vardiya/ac', { acilis_nakdi: 0 });
    expect((await y.dene('POST', `/api/pos/vardiyalar/${id}/aktar`)).durum).toBe(409);
    await kasa.post('/api/vardiya/kapat', { sayilan_nakit: 0 });
    const v = await y.get('/api/pos/vardiyalar');
    expect(v[0]).toMatchObject({ vardiya_id: id, ciro: 0, aktarildi: false });
    // satışsız vardiya: aktarılacak bir şey yok
    expect((await y.dene('POST', `/api/pos/vardiyalar/${id}/aktar`)).durum).toBe(409);
  });

  it('satış, kasa hareketi ve sayım farkı ayrı fişlere doğru hesaplarla geçer', async () => {
    const vardiyaId = await vardiyaYap();
    const s = await y.post(`/api/pos/vardiyalar/${vardiyaId}/aktar`);
    expect(s.fisler.map((f: any) => [f.kaynak_alt, f.durum])).toEqual([
      ['satis', 'onayli'], // tahsilat satışla tuttu: otomatik onay
      ['kasa', 'taslak'],
      ['sayim', 'taslak'],
    ]);

    const satis = await y.get(`/api/fisler/${s.fisler[0].id}`);
    const satir = (kod: string) => satis.satirlar.find((x: any) => x.hesap_kodu === kod);
    expect(satir('100.01')).toMatchObject({ borc: 5000 });
    expect(satir('108.01')).toMatchObject({ borc: 22000 });
    // %10 KDV dahil 270 TL: matrah 245,46 + KDV 24,54 (POS satır bazında yuvarlar)
    expect(satir('600.10').alacak + satir('391.10').alacak).toBe(27000);
    expect(satis.hazirlayan_turu).toBe('sistem');
    expect(satis.onaylayan_turu).toBe('sistem');
    expect(satis.gerekce).toContain('Tahsilatlar');

    const kasaFisi = await y.get(`/api/fisler/${s.fisler[1].id}`);
    expect(kasaFisi.satirlar.map((x: any) => [x.hesap_kodu, x.borc, x.alacak])).toEqual([
      ['770.08', 3000, 0],
      ['100.01', 0, 3000],
    ]);
    expect(kasaFisi.satirlar[0].aciklama).toBe('Kasadan masraf: Ekmek (belge F-12)');
    expect(kasaFisi.inceleme_notu).toContain('KDV');

    const sayim = await y.get(`/api/fisler/${s.fisler[2].id}`);
    expect(sayim.satirlar.map((x: any) => [x.hesap_kodu, x.borc, x.alacak])).toEqual([
      ['197.01', 500, 0],
      ['100.01', 0, 500],
    ]);

    // İkinci kez aktarılamaz
    expect((await y.dene('POST', `/api/pos/vardiyalar/${vardiyaId}/aktar`)).durum).toBe(409);
    const ozet = await y.get('/api/ozet');
    expect(ozet.onay_bekleyen).toBe(2);
    expect(ozet.aktarilmamis_vardiya).toBe(1); // yalnızca satışsız vardiya kaldı
  });

  it('otomatik onay kapalıysa satış fişi de onay bekler; reddedilen vardiya yeniden aktarılabilir', async () => {
    await y.patch('/api/ayarlar', { pos_otomatik_onay: false });
    const vardiyaId = await vardiyaYap();
    const s = await y.post(`/api/pos/vardiyalar/${vardiyaId}/aktar`);
    expect(s.fisler[0].durum).toBe('taslak');
    for (const f of s.fisler) await y.post(`/api/fisler/${f.id}/reddet`, { sebep: 'Deneme' });
    const tekrar = await y.post(`/api/pos/vardiyalar/${vardiyaId}/aktar`);
    expect(tekrar.fisler).toHaveLength(3);
  });

  it('tümünü aktar boş vardiyaları atlar ve havale tahsilatı varsayılan bankaya gider', async () => {
    await y.patch('/api/ayarlar', { varsayilan_banka_hesabi: '102.02' });
    expect((await y.dene('PATCH', '/api/ayarlar', { varsayilan_banka_hesabi: '100.01' })).durum).toBe(400);
    await kasa.post('/api/vardiya/ac', { acilis_nakdi: 0 });
    const a = await kasa.post('/api/adisyonlar', { tur: 'gel_al' });
    await kasa.post(`/api/adisyonlar/${a.adisyon.id}/satirlar`, { kalemler: [{ urun_id: pos.veri.urunler['Ayran'], miktar: 1 }] });
    await kasa.post(`/api/adisyonlar/${a.adisyon.id}/odemeler`, { yontem: 'havale' });
    await kasa.post('/api/vardiya/kapat', { sayilan_nakit: 0 });
    const r = await y.post('/api/pos/aktar');
    expect(r.aktarilan).toHaveLength(1);
    expect(r.atlanan).toBe(1);
    const f = await y.get(`/api/fisler/${r.aktarilan[0].fisler[0].id}`);
    expect(f.satirlar[0]).toMatchObject({ hesap_kodu: '102.02', borc: 5000 });
  });

  it('POS veritabanına ulaşılamazsa anlaşılır hata döner, özet yine çalışır', async () => {
    const yalniz = await muhasebeKur();
    try {
      const r = await yalniz.yonetici.dene('GET', '/api/pos/vardiyalar');
      expect(r.durum).toBe(503);
      expect(r.govde.kod).toBe('POS_ULASILAMIYOR');
      const ozet = await yalniz.yonetici.get('/api/ozet');
      expect(ozet.aktarilmamis_vardiya).toBeNull();
    } finally {
      await muhasebeKapat(yalniz);
    }
  });
});

describe('Claude kasa denetimi', () => {
  it('vardiyanın satış, kasa ve hassas işlem verisini okur, rapor yazar, kayıt oluşturmaz', async () => {
    // Önceki test veritabanını sıfırladı: yeniden giriş
    y = await o.giris('gokhan', 'cokgizli123');
    const id = await vardiyaYap();
    model.araclar(['pos_vardiya_ayrintisi', { vardiya_id: id }]).metin('Risk düzeyi: Normal\n- Kasada 5,00 TL eksik var.');
    const s = await y.post(`/api/ajan/denetim/${id}`);
    expect(s.metin).toContain('Risk düzeyi');
    const veri = JSON.parse(model.sonAracSonuclari()[0].content);
    expect(veri.vardiya.id).toBe(id);
    expect(veri.kasa_hareketleri.some((k: any) => k.tur === 'masraf')).toBe(true);
    expect(veri.personel.length).toBeGreaterThan(0);
    // Denetim ajanına fiş hazırlama aracı verilmez
    expect(model.istekler[0].tools!.map((t: any) => t.name)).not.toContain('taslak_fis_olustur');
    const c = await y.get(`/api/ajan/calismalar?vardiya_id=${id}`);
    expect(c[0]).toMatchObject({ ajan: 'denetim', durum: 'tamamlandi', olusan_fisler: [] });
  });
});

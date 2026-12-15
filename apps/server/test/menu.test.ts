import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { menuAktar } from '../src/menu-aktar';
import { ortamKur, ortamKapat, type Ortam } from './yardimci';

let o: Ortam;
const menu = JSON.parse(readFileSync(new URL('../../../veri/menu.json', import.meta.url), 'utf8'));

beforeAll(async () => {
  o = await ortamKur();
});
afterAll(() => ortamKapat(o));

describe('menü aktarımı', () => {
  it('kafe menüsünü yükler, örnek menüyü satıştan kaldırır, tekrar çalıştırınca çoğaltmaz', async () => {
    const ilk = await menuAktar(o.db, menu);
    const toplam = menu.kategoriler.reduce((t: number, k: any) => t + k.urunler.length, 0);
    expect(ilk.urun_eklenen + ilk.urun_guncellenen).toBe(toplam);
    expect(ilk.urun_pasiflesen).toBeGreaterThan(0); // örnek ürünler

    const ikinci = await menuAktar(o.db, menu);
    expect(ikinci).toMatchObject({ urun_eklenen: 0, kategori_eklenen: 0, secenek_grubu_eklenen: 0, urun_pasiflesen: 0 });

    const garson = await o.giris('garson1');
    const m = await garson.get('/api/menu');
    expect(m.urunler).toHaveLength(toplam);
    expect(m.kategoriler.map((k: any) => k.ad)).toEqual(menu.kategoriler.map((k: any) => k.ad));

    // Seçenekli ürün siparişi ve istasyon yönlendirmesi
    const tk = m.urunler.find((u: any) => u.ad === 'Türk Kahvesi');
    const grup = m.secenek_gruplari.find((g: any) => g.id === tk.secenek_grubu_idleri[0]);
    const kasa = await o.giris('kasiyer');
    await kasa.post('/api/vardiya/ac', { acilis_nakdi: 0 });
    const a = await garson.post('/api/adisyonlar', { tur: 'masa', masa_id: o.veri.masalar[0] });
    const cay = m.urunler.find((u: any) => u.ad === 'Bardak Çay');
    o.yazici.fisler = [];
    const r = await garson.post(`/api/adisyonlar/${a.adisyon.id}/satirlar`, {
      gonder: true,
      kalemler: [
        { urun_id: tk.id, miktar: 1, secenek_idleri: [grup.secenekler.find((s: any) => s.ad === 'Orta').id] },
        { urun_id: cay.id, miktar: 2 },
      ],
    });
    expect(r.adisyon.toplam).toBe(tk.fiyat + 2 * cay.fiyat);
    expect(o.yazici.fisler.map((f) => f.istasyon_adi).sort()).toEqual(['Bar', 'Çay Ocağı']);
  });

  it('fiyat değişikliği güncellenir; dosyadan çıkarılan ürün satıştan kalkar', async () => {
    const degisik = structuredClone(menu);
    degisik.kategoriler[0].urunler[0].fiyat += 500;
    const cikan = degisik.kategoriler[0].urunler.pop();
    const ozet = await menuAktar(o.db, degisik);
    expect(ozet.urun_pasiflesen).toBe(1);
    const r = await o.db.query(`SELECT aktif FROM urunler WHERE ad = $1`, [cikan.ad]);
    expect(r.rows[0].aktif).toBe(false);
    const f = await o.db.query(`SELECT fiyat FROM urunler WHERE ad = $1 AND aktif`, [degisik.kategoriler[0].urunler[0].ad]);
    expect(f.rows[0].fiyat).toBe(degisik.kategoriler[0].urunler[0].fiyat);
  });
});

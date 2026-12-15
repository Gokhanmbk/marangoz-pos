import type { Db } from './db';
import { islem, yeniId } from './db';
import { pinOzetle } from './guvenlik';

export interface OrnekVeri {
  personel: Record<'yonetici' | 'kasiyer' | 'garson1' | 'garson2' | 'mutfak', { id: string; pin: string }>;
  istasyonlar: Record<'bar' | 'mutfak' | 'pastane' | 'cay', string>;
  masalar: string[];
  urunler: Record<string, string>;
  secenekler: Record<string, string>;
}

/**
 * Boş bir veritabanına örnek kafe verisi ekler (kurulum ve test için).
 * Gerçek kullanımda PIN'ler ilk girişte yönetim ekranından değiştirilmelidir.
 */
export async function ornekVeriEkle(db: Db): Promise<OrnekVeri> {
  return islem(db, async (c) => {
    const say = await c.query('SELECT COUNT(*)::int AS n FROM personel');
    if (say.rows[0].n > 0) throw new Error('Veritabanı boş değil; örnek veri eklenmedi.');

    const personel = {} as OrnekVeri['personel'];
    const kisiler: [keyof OrnekVeri['personel'], string, string, string][] = [
      ['yonetici', 'Yönetici', 'yonetici', '1234'],
      ['kasiyer', 'Kasa', 'kasiyer', '2222'],
      ['garson1', 'Garson 1', 'garson', '1111'],
      ['garson2', 'Garson 2', 'garson', '3333'],
      ['mutfak', 'Mutfak', 'mutfak', '4444'],
    ];
    for (const [i, [anahtar, ad, rol, pin]] of kisiler.entries()) {
      const id = yeniId();
      await c.query(`INSERT INTO personel (id, ad, rol, pin_ozeti, sira) VALUES ($1,$2,$3,$4,$5)`, [id, ad, rol, await pinOzetle(pin), i]);
      personel[anahtar] = { id, pin };
    }

    const istasyonlar = {} as OrnekVeri['istasyonlar'];
    for (const [i, [anahtar, ad]] of (
      [
        ['bar', 'Bar'],
        ['mutfak', 'Mutfak'],
        ['pastane', 'Pastane'],
        ['cay', 'Çay Ocağı'],
      ] as const
    ).entries()) {
      istasyonlar[anahtar] = yeniId();
      await c.query(`INSERT INTO istasyonlar (id, ad, sira) VALUES ($1,$2,$3)`, [istasyonlar[anahtar], ad, i]);
    }

    // Salon: bahçe 4x4, iç salon 2x4
    const masalar: string[] = [];
    const bolgeler: [string, string, number, number][] = [
      ['Bahçe', 'B', 4, 4],
      ['İç Salon', 'S', 2, 4],
    ];
    for (const [bi, [ad, onek, satir, sutun]] of bolgeler.entries()) {
      const bolgeId = yeniId();
      await c.query(`INSERT INTO bolgeler (id, ad, sira) VALUES ($1,$2,$3)`, [bolgeId, ad, bi]);
      let no = 1;
      for (let r = 0; r < satir; r++)
        for (let k = 0; k < sutun; k++) {
          const id = yeniId();
          await c.query(
            `INSERT INTO masalar (id, bolge_id, ad, kapasite, x, y, genislik, yukseklik, sekil) VALUES ($1,$2,$3,$4,$5,$6,120,100,$7)`,
            [id, bolgeId, `${onek}${no++}`, 4, 30 + k * 160, 30 + r * 140, onek === 'B' && (r + k) % 3 === 0 ? 'yuvarlak' : 'kare'],
          );
          masalar.push(id);
        }
    }

    // Seçenek grupları
    const secenekler: Record<string, string> = {};
    const gruplar: Record<string, string> = {};
    const grupTanim: [string, string, boolean, boolean, [string, number][]][] = [
      ['seker', 'Şeker', false, true, [['Sade', 0], ['Az şekerli', 0], ['Orta', 0], ['Şekerli', 0]]],
      ['sut', 'Süt', false, false, [['Laktozsuz süt', 1000], ['Yulaf sütü', 2000], ['Badem sütü', 2000]]],
      ['ekstra', 'Ekstra', true, false, [['Ekstra shot', 2500], ['Karamel şurup', 1500], ['Vanilya şurup', 1500]]],
    ];
    for (const [anahtar, ad, coklu, zorunlu, liste] of grupTanim) {
      const gid = yeniId();
      gruplar[anahtar] = gid;
      await c.query(`INSERT INTO secenek_gruplari (id, ad, coklu, zorunlu) VALUES ($1,$2,$3,$4)`, [gid, ad, coklu, zorunlu]);
      for (const [i, [sad, fiyat]] of liste.entries()) {
        const sid = yeniId();
        secenekler[sad] = sid;
        await c.query(`INSERT INTO secenekler (id, grup_id, ad, ek_fiyat, sira) VALUES ($1,$2,$3,$4,$5)`, [sid, gid, sad, fiyat, i]);
      }
    }

    // Menü (örnek fiyatlar, KDV dahil, kuruş)
    const urunler: Record<string, string> = {};
    const menu: [string, string, keyof OrnekVeri['istasyonlar'], [string, number, number, string[]][]][] = [
      ['Çay', '#4C8C3F', 'cay', [
        ['Çay', 2500, 10, []],
        ['Fincan Çay', 4000, 10, []],
        ['Bitki Çayı', 9000, 10, []],
      ]],
      ['Sıcak Kahveler', '#7A5230', 'bar', [
        ['Türk Kahvesi', 9000, 10, ['seker']],
        ['Americano', 12000, 10, ['sut', 'ekstra']],
        ['Latte', 14000, 10, ['sut', 'ekstra']],
        ['Cappuccino', 14000, 10, ['sut', 'ekstra']],
      ]],
      ['Soğuk İçecekler', '#2E86AB', 'bar', [
        ['Ev Yapımı Limonata', 11000, 10, []],
        ['Soğuk Kahve', 15000, 10, ['sut', 'ekstra']],
        ['Ayran', 5000, 10, []],
        ['Maden Suyu', 4000, 10, []],
        ['Su', 2000, 10, []],
      ]],
      ['Kahvaltı', '#E0A100', 'mutfak', [
        ['Serpme Kahvaltı (Kişi)', 55000, 10, []],
        ['Menemen', 22000, 10, []],
        ['Kaşarlı Tost', 18000, 10, []],
        ['Gözleme', 20000, 10, []],
      ]],
      ['Tatlı ve Pasta', '#C2185B', 'pastane', [
        ['San Sebastian', 24000, 10, []],
        ['Brownie', 18000, 10, []],
        ['Günün Pastası', 20000, 10, []],
      ]],
    ];
    for (const [ki, [kad, renk, ist, liste]] of menu.entries()) {
      const kid = yeniId();
      await c.query(`INSERT INTO kategoriler (id, ad, sira, renk) VALUES ($1,$2,$3,$4)`, [kid, kad, ki, renk]);
      for (const [ui, [uad, fiyat, kdv, grupAnahtarlari]] of liste.entries()) {
        const uid = yeniId();
        urunler[uad] = uid;
        // Su ve maden suyu hazırlık gerektirmez: istasyonsuz, doğrudan servis
        const istasyonId = uad === 'Su' || uad === 'Maden Suyu' ? null : istasyonlar[ist];
        await c.query(
          `INSERT INTO urunler (id, kategori_id, ad, fiyat, kdv_orani, istasyon_id, sira) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [uid, kid, uad, fiyat, kdv, istasyonId, ui],
        );
        for (const [gi, g] of grupAnahtarlari.entries()) {
          await c.query(`INSERT INTO urun_secenek_gruplari (urun_id, grup_id, sira) VALUES ($1,$2,$3)`, [uid, gruplar[g], gi]);
        }
      }
    }

    return { personel, istasyonlar, masalar, urunler, secenekler };
  });
}

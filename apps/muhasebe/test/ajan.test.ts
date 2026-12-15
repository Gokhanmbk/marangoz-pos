import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { muhasebeKur, muhasebeKapat, type MuhasebeOrtami, type Istemci } from './yardimci';
import { SahteModel } from './sahte-model';
import { yetkiGerekli } from '../src/baglam';
import { xmlSadelestir } from '../src/ajan/ajanlar';

let o: MuhasebeOrtami;
let y: Istemci;
let model: SahteModel;

beforeAll(async () => {
  o = await muhasebeKur(undefined, { gonder: (p) => model.gonder(p) });
  y = o.yonetici;
});
afterAll(async () => muhasebeKapat(o));
beforeEach(() => {
  model = new SahteModel();
});

// 1x1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const faturaFisi = (belge_no: string) => ({
  tarih: '2026-12-10',
  aciklama: 'Kocaeli Elektrik elektrik faturası',
  belge_turu: 'e-Fatura',
  belge_no,
  belge_tarihi: '2026-12-10',
  gerekce: 'Elektrik gideri 770.02, %20 KDV 191.20, ödeme bilgisi yok: 320.01',
  inceleme_notu: 'Yeni tedarikçi: Kocaeli Elektrik A.Ş., VKN 1234567890 — cari kartı açılmalı',
  satirlar: [
    { hesap_kodu: '770.02', aciklama: 'Elektrik', borc: 100000, alacak: 0 },
    { hesap_kodu: '191.20', aciklama: 'KDV %20', borc: 20000, alacak: 0 },
    { hesap_kodu: '320.01', aciklama: 'Kocaeli Elektrik', borc: 0, alacak: 120000 },
  ],
});

describe('Claude belge ajanı', () => {
  it('belgeyi okur, araçları kullanır ve onay bekleyen taslak fiş hazırlar', async () => {
    const belge = await y.post('/api/belgeler', { ad: 'elektrik.png', mime: 'image/png', veri_base64: PNG });
    expect(belge.mime).toBe('image/png');
    // Aynı dosya ikinci kez kaydedilmez
    expect((await y.post('/api/belgeler', { ad: 'kopya.png', mime: 'image/png', veri_base64: PNG })).zaten_vardi).toBe(true);

    model
      .araclar(['cari_ara', { arama: '1234567890' }], ['fis_ara', { arama: 'EAR2026000001' }], ['hesap_plani_ara', { arama: 'elektrik' }])
      .araclar(['taslak_fis_olustur', faturaFisi('EAR2026000001')])
      .metin('Elektrik faturası için taslak fiş hazırladım.');
    const s = await y.post(`/api/ajan/belge/${belge.id}`, {});
    expect(s.durum).toBe('tamamlandi');
    expect(s.metin).toContain('taslak');
    expect(s.olusan_fisler).toHaveLength(1);

    // Model belgeyi görsel olarak aldı, araçlar tanımlıydı, önbellek açıktı
    const ilk = model.istekler[0];
    expect((ilk.messages[0].content as any[])[0].type).toBe('image');
    expect(ilk.tools!.map((t: any) => t.name)).toContain('taslak_fis_olustur');
    expect(ilk.tools!.map((t: any) => t.name)).not.toContain('mizan');
    expect(ilk.cache_control).toEqual({ type: 'ephemeral' });
    // Üç araç sonucu tek mesajda döndü
    const ikinci = model.istekler[1].messages.at(-1)!;
    expect((ikinci.content as any[]).filter((b) => b.type === 'tool_result')).toHaveLength(3);
    expect(JSON.parse((ikinci.content as any[])[2].content).some((h: any) => h.kod === '770.02')).toBe(true);

    const fis = await y.get(`/api/fisler/${s.olusan_fisler[0]}`);
    expect(fis).toMatchObject({ durum: 'taslak', kaynak: 'ajan', hazirlayan_turu: 'claude', hazirlayan_adi: 'Gökhan', belge_id: belge.id, belge_adi: 'elektrik.png' });
    expect(fis.ajan_calisma_id).toBe(s.calisma_id);
    expect(fis.inceleme_notu).toContain('Yeni tedarikçi');

    // Çalışma maliyetiyle kayıtlı: 3 istek x (1000 giriş + 200 çıkış + 500 önbellek okuma)
    const c = await y.get(`/api/ajan/calismalar/${s.calisma_id}`);
    expect(c.arac_cagrilari).toHaveLength(4);
    expect(c.olusan_fisler).toEqual(s.olusan_fisler);
    expect(c.maliyet_usd).toBeCloseTo((3 * (1000 * 4 + 200 * 20 + 500 * 0.2)) / 1e6, 6);
    expect((await y.get('/api/ajan/durum')).bu_ay_harcama_usd).toBeGreaterThan(0);

    // Belgenin içeriği indirilebilir; aynı belge ikinci kez okutulamaz (fişi var)
    const icerik = await o.app.inject({ method: 'GET', url: `/api/belgeler/${belge.id}/icerik`, headers: { authorization: (await girisBasligi()) } });
    expect(icerik.headers['content-type']).toBe('image/png');
    expect((await y.dene('POST', `/api/ajan/belge/${belge.id}`, {})).durum).toBe(409);

    // Onay kullanıcıda
    const onayli = await y.post(`/api/fisler/${fis.id}/onayla`);
    expect(onayli.durum).toBe('onayli');
  });

  it('aynı belge numarasıyla ikinci fişi ve dengesiz fişi reddeder; hata modele geri döner', async () => {
    const belge = await y.post('/api/belgeler', { ad: 'b.xml', mime: 'text/xml', veri_base64: Buffer.from('<Invoice><ID>EAR2026000001</ID></Invoice>').toString('base64') });
    const dengesiz = faturaFisi('X-1');
    dengesiz.satirlar[2].alacak = 110000;
    model
      .araclar(['taslak_fis_olustur', faturaFisi('EAR2026000001')], ['taslak_fis_olustur', dengesiz], ['fis_onayla', { id: 'x' }])
      .metin('Bu fatura zaten kayıtlı.');
    const s = await y.post(`/api/ajan/belge/${belge.id}`, {});
    expect(s.olusan_fisler).toHaveLength(0);
    const sonuclar = model.sonAracSonuclari();
    expect(sonuclar.every((r) => r.is_error)).toBe(true);
    expect(sonuclar[0].content).toContain('Mükerrer');
    expect(sonuclar[2].content).toContain('Bilinmeyen araç');
    // XML metin olarak verildi
    expect((model.istekler[0].messages[0].content as any[])[0]).toMatchObject({ type: 'document', source: { type: 'text' } });
  });

  it('desteklenmeyen dosya türünü kabul etmez', async () => {
    expect((await y.dene('POST', '/api/belgeler', { ad: 'a.exe', mime: 'application/octet-stream', veri_base64: 'AAAA' })).durum).toBe(400);
  });

  it('e-Fatura XML içindeki gömülü dosyalar modele gönderilmez', () => {
    const x = xmlSadelestir('<Invoice><cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf">JVBERi0xLjQK...</cbc:EmbeddedDocumentBinaryObject><cbc:ID>A1</cbc:ID></Invoice>');
    expect(x).not.toContain('JVBERi');
    expect(x).toContain('<cbc:ID>A1</cbc:ID>');
  });
});

describe('Claude yetki sınırı', () => {
  it('Claude onaylayamaz, ayar ve kullanıcı değiştiremez', () => {
    const b = { tur: 'claude' as const, baslatan: null, calismaId: 'x' };
    expect(() => yetkiGerekli(b, 'defter.yaz')).not.toThrow();
    for (const y of ['defter.onayla', 'ayar.yonet', 'kullanici.yonet'] as const) expect(() => yetkiGerekli(b, y)).toThrow(/Claude/);
  });

  it('salt okuma yetkili müşavir sohbet edebilir ama Claude onun adına taslak hazırlayamaz', async () => {
    await y.post('/api/kullanicilar', { ad: 'Müşavir', kullanici_adi: 'musavir', sifre: 'musavir123', rol: 'musavir' });
    const m = await o.giris('musavir', 'musavir123');
    expect((await m.dene('POST', '/api/belgeler', { ad: 'x.png', mime: 'image/png', veri_base64: PNG })).durum).toBe(403);
    model.araclar(['taslak_fis_olustur', faturaFisi('M-1')]).metin('Yetkim yok.');
    const s = await m.post('/api/ajan/sohbet', { soru: 'Şu faturayı kaydet' });
    expect(s.olusan_fisler).toHaveLength(0);
    expect(model.sonAracSonuclari()[0]).toMatchObject({ is_error: true });
  });
});

describe('Danışman sohbeti', () => {
  it('çok turlu sohbet önceki mesajlarla sürer ve ekranda gösterilir', async () => {
    model.araclar(['gelir_tablosu', { bas: '2026-12-01', bit: '2026-12-31' }]).metin('Aralıkta 1.000,00 TL elektrik gideri var.');
    const a = await y.post('/api/ajan/sohbet', { soru: 'Bu ay giderlerimiz ne?' });
    expect(a.durum).toBe('tamamlandi');
    expect(JSON.parse(model.sonAracSonuclari()[0].content).gider_toplami).toBe(100000);

    model.metin('Kira kaydı yok.');
    const b = await y.post('/api/ajan/sohbet', { soru: 'Kira ödedik mi?', sohbet_id: a.calisma_id });
    expect(b.calisma_id).toBe(a.calisma_id);
    const gonderilen = model.istekler.at(-1)!.messages;
    expect(gonderilen).toHaveLength(5); // soru, araç, sonuç, yanıt, yeni soru
    expect(gonderilen[0].content).toBe('Bu ay giderlerimiz ne?');

    const c = await y.get(`/api/ajan/calismalar/${a.calisma_id}`);
    expect(c.sohbet.map((x: any) => x.rol)).toEqual(['kullanici', 'claude', 'kullanici', 'claude']);
    expect(c.baslik).toBe('Bu ay giderlerimiz ne?');
  });

  it('model reddederse ya da API hata verirse çalışma hata olarak kaydedilir', async () => {
    model.ozel(() => ({ stop_reason: 'refusal', content: [] }));
    const s = await y.post('/api/ajan/sohbet', { soru: 'merhaba' });
    expect(s.durum).toBe('hata');
    const s2 = await y.post('/api/ajan/sohbet', { soru: 'merhaba' }); // yanıt kalmadı → istemci hatası
    expect(s2.hata).toContain('Sahte modelde yanıt kalmadı');
    expect((await y.get(`/api/ajan/calismalar/${s2.calisma_id}`)).durum).toBe('hata');
  });
});

describe('Ajan bütçesi ve anahtar', () => {
  it('aylık bütçe dolunca yeni çalışma başlamaz; ajanlar kapatılabilir', async () => {
    await y.patch('/api/ayarlar', { ajan_aylik_butce_usd: 0 });
    const r = await y.dene('POST', '/api/ajan/sohbet', { soru: 'merhaba' });
    expect(r.durum).toBe(429);
    expect(r.govde.kod).toBe('BUTCE_DOLDU');
    await y.patch('/api/ayarlar', { ajan_aylik_butce_usd: 30, ajanlar_acik: false });
    expect((await y.dene('POST', '/api/ajan/sohbet', { soru: 'merhaba' })).durum).toBe(503);
    await y.patch('/api/ayarlar', { ajanlar_acik: true });
    expect(model.istekler).toHaveLength(0);
  });

  it('API anahtarı yoksa ajanlar kapalıdır', async () => {
    const o2 = await muhasebeKur();
    const d = await o2.yonetici.get('/api/ajan/durum');
    expect(d).toMatchObject({ anahtar_tanimli: false, model: 'claude-opus-5-5' });
    const r = await o2.yonetici.dene('POST', '/api/ajan/sohbet', { soru: 'merhaba' });
    expect(r.durum).toBe(503);
    expect(r.govde.hata).toContain('ANTHROPIC_API_KEY');
    await muhasebeKapat(o2);
  });
});

async function girisBasligi() {
  const r = await o.app.inject({ method: 'POST', url: '/api/oturum/giris', payload: { kullanici_adi: 'gokhan', sifre: 'cokgizli123' } });
  return `Bearer ${r.json().token}`;
}

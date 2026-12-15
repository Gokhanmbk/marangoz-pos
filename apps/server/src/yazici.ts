import net from 'node:net';
import iconv from 'iconv-lite';

export interface MutfakFisiYazdirma {
  istasyon_id?: string;
  adisyon_id?: string;
  istasyon_adi: string;
  yazici_ip: string | null;
  yazici_port: number;
  adisyon_no: number;
  masa_adi: string | null;
  tur: string;
  garson_adi: string;
  zaman: Date;
  satirlar: { miktar: number; urun_adi: string; secenekler: string[]; not: string | null }[];
  /** İptal fişi: mutfağa gönderilmiş ürün iptal edildiğinde */
  iptal?: boolean;
  /** Yazıcı arızası yüzünden geç basılan fiş: üstüne uyarı basılır */
  gecikme_dk?: number;
}

export interface Yazici {
  yazdir(fis: MutfakFisiYazdirma): Promise<void>;
}

const ESC = 0x1b;
const GS = 0x1d;
const SATIR_GENISLIGI = 42; // 80 mm, Font A

/** Mutfak/bar fişini ESC/POS komutlarına çevirir (Türkçe karakterler için PC857 kod sayfası). */
export function escPosFisi(f: MutfakFisiYazdirma): Buffer {
  const parcalar: Buffer[] = [];
  const komut = (...b: number[]) => parcalar.push(Buffer.from(b));
  const yazi = (s: string) => parcalar.push(iconv.encode(s, 'cp857'));
  const satir = (s = '') => yazi(s + '\n');

  komut(ESC, 0x40); // başlat
  komut(ESC, 0x74, 13); // kod sayfası PC857 (Türkçe)
  komut(ESC, 0x61, 1); // ortala
  komut(GS, 0x21, 0x11); // çift en, çift boy
  satir(f.iptal ? `*** IPTAL ***` : f.istasyon_adi.toLocaleUpperCase('tr-TR'));
  komut(GS, 0x21, 0x00);
  if (f.iptal) satir(f.istasyon_adi);
  if (f.gecikme_dk) {
    komut(ESC, 0x45, 1);
    satir(`GECİKMELİ FİŞ (${f.gecikme_dk} dk önce)`);
    komut(ESC, 0x45, 0);
  }
  komut(GS, 0x21, 0x11);
  satir(f.masa_adi ? `MASA ${f.masa_adi}` : f.tur === 'paket' ? 'PAKET' : 'GEL-AL');
  komut(GS, 0x21, 0x00);
  komut(ESC, 0x61, 0); // sola yasla
  satir(`Adisyon #${f.adisyon_no}   Garson: ${f.garson_adi}`);
  satir(f.zaman.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' }));
  satir('-'.repeat(SATIR_GENISLIGI));
  for (const s of f.satirlar) {
    komut(GS, 0x21, 0x01); // çift boy
    komut(ESC, 0x45, 1);
    satir(`${s.miktar} x ${s.urun_adi}`);
    komut(ESC, 0x45, 0);
    komut(GS, 0x21, 0x00);
    for (const sec of s.secenekler) satir(`    + ${sec}`);
    if (s.not) satir(`    NOT: ${s.not}`);
  }
  satir('-'.repeat(SATIR_GENISLIGI));
  satir('\n\n');
  komut(GS, 0x56, 66, 0); // kağıdı kes
  return Buffer.concat(parcalar);
}

/** Ağdaki termal yazıcıya (TCP 9100) doğrudan gönderir. */
export class AgYazicisi implements Yazici {
  constructor(private zamanAsimiMs = 4000) {}

  async yazdir(f: MutfakFisiYazdirma): Promise<void> {
    if (!f.yazici_ip) return; // istasyon yalnızca ekran kullanıyor
    const veri = escPosFisi(f);
    await new Promise<void>((tamam, hata) => {
      const soket = net.createConnection({ host: f.yazici_ip!, port: f.yazici_port });
      const zamanlayici = setTimeout(() => {
        soket.destroy();
        hata(new Error('yazıcı yanıt vermedi'));
      }, this.zamanAsimiMs);
      soket.on('error', (e) => {
        clearTimeout(zamanlayici);
        hata(e);
      });
      soket.on('connect', () => {
        soket.end(veri, () => {
          clearTimeout(zamanlayici);
          tamam();
        });
      });
    });
  }
}

/** Testlerde ve yazıcısız ortamda kullanılan sahte yazıcı */
export class BellekYazicisi implements Yazici {
  fisler: (MutfakFisiYazdirma & { basilan_ip: string | null })[] = [];
  /** Kapalıymış gibi davranacak yazıcı adresleri (testlerde arıza denemek için) */
  kapali = new Set<string>();
  async yazdir(f: MutfakFisiYazdirma): Promise<void> {
    if (f.yazici_ip && this.kapali.has(f.yazici_ip)) throw new Error('yazıcı yanıt vermedi');
    this.fisler.push({ ...f, basilan_ip: f.yazici_ip });
  }
}

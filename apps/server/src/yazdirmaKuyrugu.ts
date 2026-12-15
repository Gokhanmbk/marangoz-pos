import type pg from 'pg';
import type { Db } from './db';
import { yeniId } from './db';
import type { Yayin } from './yayin';
import type { MutfakFisiYazdirma, Yazici } from './yazici';

/** Bu süreden geç basılan fişin üstüne "gecikmeli" uyarısı basılır */
const GECIKME_ESIGI_DK = 2;

export interface KuyrukDurumu {
  bekleyen: number;
  istasyonlar: { istasyon_id: string; istasyon_adi: string; bekleyen: number; en_eski: string; son_hata: string | null }[];
}

/**
 * Kalıcı fiş kuyruğu. Fişler siparişle aynı veritabanı işleminde kaydedilir (`ekle`),
 * ardından sırayla basılır. Asıl yazıcı yanıt vermezse yedek yazıcı denenir; ikisi de
 * kapalıysa fiş kuyrukta bekler ve birkaç saniyede bir yeniden denenir. Sunucu yeniden
 * başlasa bile bekleyen fişler kaybolmaz. Her istasyonun fişleri kendi sırasını korur.
 */
export class YazdirmaKuyrugu {
  private calisan: Promise<void> | null = null;
  private tekrarIstendi = false;
  private zamanlayici: NodeJS.Timeout | undefined;
  /** Son denemede basılamayan istasyonlar: yalnızca durum değişince haber verilir */
  private arizali = new Set<string>();

  constructor(
    private db: Db,
    private yazici: Yazici,
    private yayin: Yayin,
    private hataBildir: (e: unknown) => void = () => {},
  ) {}

  /** Fişleri kuyruğa yazar; çağıran veritabanı işleminin içinde çalışır. */
  async ekle(c: pg.PoolClient, fisler: MutfakFisiYazdirma[]): Promise<string[]> {
    const idler: string[] = [];
    for (const f of fisler) {
      if (!f.istasyon_id) continue;
      const id = yeniId();
      await c.query(`INSERT INTO yazdirma_isleri (id, istasyon_id, adisyon_id, fis) VALUES ($1,$2,$3,$4)`, [
        id,
        f.istasyon_id,
        f.adisyon_id ?? null,
        JSON.stringify(f),
      ]);
      idler.push(id);
    }
    return idler;
  }

  /** Arka planda düzenli yeniden denemeyi başlatır. */
  baslat(aralikMs = 5000) {
    this.zamanlayici = setInterval(() => void this.isle(), aralikMs);
    void this.isle();
  }

  async durdur() {
    clearInterval(this.zamanlayici);
    await this.calisan;
  }

  /**
   * Bekleyen fişleri basar. Aynı anda tek tur çalışır; tur sürerken gelen istek
   * tur bitince bir tur daha çalıştırır.
   */
  isle(): Promise<void> {
    if (this.calisan) {
      this.tekrarIstendi = true;
      return this.calisan;
    }
    this.calisan = (async () => {
      do {
        this.tekrarIstendi = false;
        try {
          await this.tur();
        } catch (e) {
          this.hataBildir(e);
        }
      } while (this.tekrarIstendi);
    })().finally(() => {
      this.calisan = null;
    });
    return this.calisan;
  }

  private async tur() {
    const isler = await this.db.query(
      `SELECT y.id, y.istasyon_id, y.fis, y.created_at, i.ad, i.yazici_ip, i.yazici_port, i.yedek_yazici_ip, i.yedek_yazici_port
       FROM yazdirma_isleri y JOIN istasyonlar i ON i.id = y.istasyon_id
       WHERE y.durum = 'bekliyor' ORDER BY y.created_at, y.id`,
    );
    const istasyonaGore = new Map<string, typeof isler.rows>();
    for (const r of isler.rows) {
      const liste = istasyonaGore.get(r.istasyon_id) ?? [];
      liste.push(r);
      istasyonaGore.set(r.istasyon_id, liste);
    }
    let degisti = false;
    // İstasyonlar birbirini beklemez; bir istasyonun içinde sıra korunur
    await Promise.all(
      [...istasyonaGore].map(async ([istasyonId, liste]) => {
        for (const r of liste) {
          const hedefler = [
            r.yazici_ip ? { ip: r.yazici_ip as string, port: r.yazici_port as number } : null,
            r.yedek_yazici_ip ? { ip: r.yedek_yazici_ip as string, port: r.yedek_yazici_port as number } : null,
          ].filter((h): h is { ip: string; port: number } => h !== null);
          if (hedefler.length === 0) {
            // Yazıcısı kaldırılmış istasyon: fiş yalnızca ekranda görünür
            await this.db.query(`UPDATE yazdirma_isleri SET durum = 'iptal', son_hata = 'istasyonun yazıcısı yok' WHERE id = $1`, [r.id]);
            degisti = true;
            continue;
          }
          const gecikmeDk = Math.floor((Date.now() - new Date(r.created_at).getTime()) / 60_000);
          const fis: MutfakFisiYazdirma = {
            ...r.fis,
            istasyon_adi: r.ad,
            zaman: new Date(r.fis.zaman),
            gecikme_dk: gecikmeDk >= GECIKME_ESIGI_DK ? gecikmeDk : undefined,
          };
          let basilan: string | null = null;
          let sonHata = '';
          for (const h of hedefler) {
            try {
              await this.yazici.yazdir({ ...fis, yazici_ip: h.ip, yazici_port: h.port });
              basilan = h.ip;
              break;
            } catch (e) {
              sonHata = `${h.ip}: ${(e as Error).message}`;
            }
          }
          if (basilan) {
            await this.db.query(
              `UPDATE yazdirma_isleri SET durum = 'basildi', basildi_at = now(), basilan_yazici = $2, deneme = deneme + 1 WHERE id = $1`,
              [r.id, basilan],
            );
            degisti = true;
            if (this.arizali.delete(istasyonId)) {
              this.yayin.gonder({ tip: 'yazici_hatasi', istasyon_adi: r.ad, mesaj: `${r.ad} yazıcısı yeniden çalışıyor, bekleyen fişler basıldı`, duzeldi: true });
            }
          } else {
            await this.db.query(`UPDATE yazdirma_isleri SET deneme = deneme + 1, son_hata = $2 WHERE id = $1`, [r.id, sonHata]);
            if (!this.arizali.has(istasyonId)) {
              this.arizali.add(istasyonId);
              degisti = true;
              this.yayin.gonder({
                tip: 'yazici_hatasi',
                istasyon_adi: r.ad,
                mesaj: `${r.ad} yazıcısına ulaşılamıyor. Fişler sırada; yazıcı açılınca otomatik basılacak.`,
              });
            }
            return; // sırayı bozmamak için bu istasyonun sonraki fişlerini bekletir
          }
        }
      }),
    );
    if (degisti) this.yayin.gonder({ tip: 'yazdirma' });
  }

  /** Verilen işlerden, yazıcısı arızalı olduğu için hâlâ basılmamış olanlar */
  async bekleyenler(idler: string[]): Promise<{ id: string; istasyon_adi: string }[]> {
    if (idler.length === 0) return [];
    const r = await this.db.query(
      `SELECT y.id, y.istasyon_id, i.ad AS istasyon_adi FROM yazdirma_isleri y JOIN istasyonlar i ON i.id = y.istasyon_id
       WHERE y.id = ANY($1) AND y.durum = 'bekliyor'`,
      [idler],
    );
    return r.rows.filter((x) => this.arizali.has(x.istasyon_id));
  }

  /** Bir istasyonun bekleyen fişlerini iptal eder (örn. yazıcı uzun süre arızalı, ürünler ekrandan hazırlandı) */
  async iptalEt(istasyonId: string, personelId: string): Promise<number> {
    const r = await this.db.query(
      `UPDATE yazdirma_isleri SET durum = 'iptal', iptal_eden = $2 WHERE istasyon_id = $1 AND durum = 'bekliyor'`,
      [istasyonId, personelId],
    );
    this.arizali.delete(istasyonId);
    this.yayin.gonder({ tip: 'yazdirma' });
    return r.rowCount ?? 0;
  }

  async durum(): Promise<KuyrukDurumu> {
    const r = await this.db.query(
      `SELECT y.istasyon_id, i.ad AS istasyon_adi, count(*)::int AS bekleyen, min(y.created_at) AS en_eski,
              (array_agg(y.son_hata ORDER BY y.created_at) FILTER (WHERE y.son_hata IS NOT NULL))[1] AS son_hata
       FROM yazdirma_isleri y JOIN istasyonlar i ON i.id = y.istasyon_id
       WHERE y.durum = 'bekliyor' GROUP BY y.istasyon_id, i.ad ORDER BY i.ad`,
    );
    return { bekleyen: r.rows.reduce((t, x) => t + x.bekleyen, 0), istasyonlar: r.rows };
  }
}

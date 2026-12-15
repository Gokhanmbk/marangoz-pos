import type Anthropic from '@anthropic-ai/sdk';
import type { MuhasebeKullanici } from '@marangoz/shared';
import { type Db, yeniId } from '../db';
import type { Baglam } from '../baglam';
import { IsHatasi } from '../hatalar';
import { ayarlariOku } from '../servisler/ayarlar';
import { AJAN_MODELI, type Kullanim, type ModelIstemcisi, kullanimEkle, maliyetUsd } from './model';
import { type AracSeti, aracCalistir, aracTanimlari } from './araclar';

type Mesaj = Anthropic.Beta.BetaMessageParam;

/** Bir çalışmada modele en fazla kaç kez gidilir (sonsuz döngüye karşı) */
const AZAMI_TUR = 25;
const AZAMI_CIKTI = 16000;

export interface AjanCalistirmaGirdisi {
  db: Db;
  posDb: Db;
  istemci: ModelIstemcisi | null;
  ajan: 'belge' | 'denetim' | 'danisman';
  baslik: string;
  baslatan: MuhasebeKullanici | null;
  sistem: string;
  /** Konuşma: yeni çalışmada ilk kullanıcı mesajı; sohbette önceki mesajlar + yeni soru */
  mesajlar: Mesaj[];
  araclar: AracSeti;
  belgeId?: string | null;
  vardiyaId?: string | null;
  /** Var olan bir sohbet çalışmasını sürdürür */
  calismaId?: string;
}

export interface AjanSonucu {
  calisma_id: string;
  durum: 'tamamlandi' | 'hata';
  metin: string | null;
  hata: string | null;
  olusan_fisler: string[];
  maliyet_usd: number;
}

/** Ajan çalıştırılabilir mi: anahtar, açık/kapalı ayarı ve aylık bütçe */
export async function ajanKullanilabilirMi(db: Db, istemci: ModelIstemcisi | null) {
  if (!istemci) {
    throw new IsHatasi(503, 'Claude API anahtarı tanımlı değil. Sunucudaki .env dosyasına ANTHROPIC_API_KEY ekleyip programı yeniden başlatın.', 'AJAN_KAPALI');
  }
  const a = await ayarlariOku(db);
  if (!a.ajanlar_acik) throw new IsHatasi(503, 'Claude ajanları Ayarlar ekranından kapatılmış.', 'AJAN_KAPALI');
  const harcama = await buAyHarcama(db);
  if (harcama >= a.ajan_aylik_butce_usd) {
    throw new IsHatasi(
      429,
      `Bu ayın Claude bütçesi doldu (${harcama.toFixed(2)} / ${a.ajan_aylik_butce_usd} USD). Ayarlar ekranından artırabilirsiniz.`,
      'BUTCE_DOLDU',
    );
  }
}

export async function buAyHarcama(db: Db): Promise<number> {
  const r = await db.query(
    `SELECT COALESCE(SUM(maliyet_usd), 0)::float AS t FROM ajan_calismalari
     WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'Europe/Istanbul') AT TIME ZONE 'Europe/Istanbul'`,
  );
  return Number(r.rows[0].t);
}

const ozet = (s: string, n = 300) => (s.length > n ? s.slice(0, n) + '…' : s);

/**
 * Elle yazılmış ajan döngüsü: model araç isterse araç burada, kafenin kendi veritabanında çalışır;
 * sonuç modele geri verilir, model bitirene kadar sürer. Her çalışma token ve maliyetiyle kaydedilir.
 */
export async function ajanCalistir(g: AjanCalistirmaGirdisi): Promise<AjanSonucu> {
  await ajanKullanilabilirMi(g.db, g.istemci);
  const istemci = g.istemci!;
  const { db } = g;

  let calismaId = g.calismaId;
  if (calismaId) {
    await db.query(`UPDATE ajan_calismalari SET durum = 'calisiyor', hata = NULL, updated_at = now() WHERE id = $1`, [calismaId]);
  } else {
    calismaId = yeniId();
    await db.query(
      `INSERT INTO ajan_calismalari (id, ajan, baslatan_id, model, baslik, belge_id, vardiya_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [calismaId, g.ajan, g.baslatan?.id ?? null, AJAN_MODELI, g.baslik, g.belgeId ?? null, g.vardiyaId ?? null],
    );
  }

  const b: Baglam = { tur: 'claude', baslatan: g.baslatan, calismaId };
  const x = { db, posDb: g.posDb, b, belgeId: g.belgeId ?? null, olusanFisler: [] as string[] };
  const kullanim: Kullanim = { giris: 0, cikis: 0, onbellekOkuma: 0, onbellekYazma: 0 };
  const cagrilar: Array<{ ad: string; hata: boolean; ozet: string }> = [];
  const mesajlar: Mesaj[] = [...g.mesajlar];
  const tools = aracTanimlari(g.araclar);

  let metin: string | null = null;
  let hata: string | null = null;
  try {
    for (let tur = 0; ; tur++) {
      if (tur >= AZAMI_TUR) throw new Error(`Ajan ${AZAMI_TUR} adımda bitiremedi; işlem durduruldu.`);
      const yanit = await istemci.gonder({
        max_tokens: AZAMI_CIKTI,
        system: g.sistem,
        tools,
        messages: mesajlar,
        cache_control: { type: 'ephemeral' },
      });
      kullanimEkle(kullanim, yanit.usage);
      mesajlar.push({ role: 'assistant', content: yanit.content as any });

      if (yanit.stop_reason === 'refusal') throw new Error('Claude bu isteği güvenlik gerekçesiyle yanıtlamadı.');
      if (yanit.stop_reason === 'pause_turn') continue;
      if (yanit.stop_reason === 'tool_use') {
        const sonuclar: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const blok of yanit.content) {
          if (blok.type !== 'tool_use') continue;
          const s = await aracCalistir(g.araclar, blok.name, blok.input, x);
          cagrilar.push({ ad: blok.name, hata: s.hata, ozet: ozet(s.icerik, 200) });
          sonuclar.push({ type: 'tool_result', tool_use_id: blok.id, content: s.icerik, ...(s.hata ? { is_error: true } : {}) });
        }
        mesajlar.push({ role: 'user', content: sonuclar });
        continue;
      }
      metin = yanit.content
        .filter((c): c is Anthropic.Beta.BetaTextBlock => c.type === 'text')
        .map((c) => c.text)
        .join('\n')
        .trim();
      if (yanit.stop_reason === 'max_tokens') metin = (metin ? metin + '\n\n' : '') + '(Yanıt uzunluk sınırında kesildi.)';
      break;
    }
  } catch (e: any) {
    hata = e instanceof IsHatasi ? e.message : `Claude çalışması başarısız: ${e?.message ?? e}`;
  }

  const maliyet = maliyetUsd(kullanim);
  await db.query(
    `UPDATE ajan_calismalari SET durum = $2, sonuc_metni = $3, hata = $4,
       arac_cagrilari = arac_cagrilari || $5::jsonb, mesajlar = $6,
       giris_token = giris_token + $7, cikis_token = cikis_token + $8,
       onbellek_okuma_token = onbellek_okuma_token + $9, onbellek_yazma_token = onbellek_yazma_token + $10,
       maliyet_usd = maliyet_usd + $11, updated_at = now()
     WHERE id = $1`,
    [
      calismaId,
      hata ? 'hata' : 'tamamlandi',
      metin,
      hata,
      JSON.stringify(cagrilar),
      // Belgenin kendisi (base64) tekrar saklanmasın: yalnızca sohbetlerde konuşma tutulur
      g.ajan === 'danisman' ? JSON.stringify(mesajlar) : null,
      kullanim.giris,
      kullanim.cikis,
      kullanim.onbellekOkuma,
      kullanim.onbellekYazma,
      maliyet,
    ],
  );
  return { calisma_id: calismaId, durum: hata ? 'hata' : 'tamamlandi', metin, hata, olusan_fisler: x.olusanFisler, maliyet_usd: maliyet };
}

import Anthropic from '@anthropic-ai/sdk';

/** Ajanların kullandığı model. */
export const AJAN_MODELI = 'claude-opus-5-5';

/** Claude Opus 5.5 fiyatları, milyon token başına USD (Aralık 2026) */
const FIYAT = { giris: 4, cikis: 20, onbellekOkuma: 0.2, onbellekYazma: 5 };

export type IstekParametreleri = Omit<Anthropic.Beta.MessageCreateParamsNonStreaming, 'model' | 'betas' | 'fallbacks'>;

/** Modele istek gönderen katman. Testlerde sahte bir uygulama verilir. */
export interface ModelIstemcisi {
  gonder(p: IstekParametreleri): Promise<Anthropic.Beta.BetaMessage>;
}

/**
 * Gerçek Claude API istemcisi. Anahtar ANTHROPIC_API_KEY ortam değişkeninden okunur.
 * Güvenlik sınıflandırıcısı bir isteği reddederse sunucu tarafında önerilen modelle yeniden denenir.
 */
export function claudeIstemcisi(): ModelIstemcisi {
  const client = new Anthropic({ maxRetries: 3, timeout: 10 * 60 * 1000 });
  return {
    gonder: (p) =>
      client.beta.messages.create({
        ...p,
        model: AJAN_MODELI,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      }),
  };
}

export interface Kullanim {
  giris: number;
  cikis: number;
  onbellekOkuma: number;
  onbellekYazma: number;
}

export function kullanimEkle(t: Kullanim, u: Anthropic.Beta.BetaUsage) {
  t.giris += u.input_tokens ?? 0;
  t.cikis += u.output_tokens ?? 0;
  t.onbellekOkuma += u.cache_read_input_tokens ?? 0;
  t.onbellekYazma += u.cache_creation_input_tokens ?? 0;
}

export function maliyetUsd(k: Kullanim): number {
  return (k.giris * FIYAT.giris + k.cikis * FIYAT.cikis + k.onbellekOkuma * FIYAT.onbellekOkuma + k.onbellekYazma * FIYAT.onbellekYazma) / 1_000_000;
}

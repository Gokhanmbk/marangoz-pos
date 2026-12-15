import type Anthropic from '@anthropic-ai/sdk';
import type { IstekParametreleri, ModelIstemcisi } from '../src/ajan/model';

type Blok = Anthropic.Beta.BetaContentBlock;

/** Sırayla verilen yanıtları döndüren sahte Claude; gelen istekleri saklar. */
export class SahteModel implements ModelIstemcisi {
  istekler: IstekParametreleri[] = [];
  private sira: Array<(p: IstekParametreleri) => { content: Blok[]; stop_reason: Anthropic.Beta.BetaStopReason }> = [];

  /** Bir sonraki yanıt: araç çağrıları */
  araclar(...cagrilar: Array<[string, unknown]>) {
    this.sira.push(() => ({
      stop_reason: 'tool_use',
      content: cagrilar.map(([name, input], i) => ({ type: 'tool_use', id: `toolu_${this.istekler.length}_${i}`, name, input }) as any),
    }));
    return this;
  }

  /** Bir sonraki yanıt: düz metinle bitiş */
  metin(text: string) {
    this.sira.push(() => ({ stop_reason: 'end_turn', content: [{ type: 'text', text, citations: null } as any] }));
    return this;
  }

  ozel(f: (p: IstekParametreleri) => { content: Blok[]; stop_reason: Anthropic.Beta.BetaStopReason }) {
    this.sira.push(f);
    return this;
  }

  async gonder(p: IstekParametreleri): Promise<Anthropic.Beta.BetaMessage> {
    // Konuşma sonradan değişmesin diye kopyası saklanır
    this.istekler.push(JSON.parse(JSON.stringify(p)));
    const f = this.sira.shift();
    if (!f) throw new Error('Sahte modelde yanıt kalmadı');
    const { content, stop_reason } = f(p);
    return {
      id: 'msg_sahte',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-5',
      content,
      stop_reason,
      stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 500, cache_creation_input_tokens: 0 } as any,
    } as any;
  }

  /** Son istekte modele dönen araç sonuçları */
  sonAracSonuclari(): Array<{ content: string; is_error?: boolean }> {
    const son = this.istekler[this.istekler.length - 1].messages.at(-1)!;
    return (son.content as any[]).filter((b) => b.type === 'tool_result');
  }
}

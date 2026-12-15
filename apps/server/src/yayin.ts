import type { YayinOlayi } from '@marangoz/shared';

type Dinleyici = (o: YayinOlayi) => void;

/** Masa, adisyon ve mutfak değişikliklerini bağlı tüm cihazlara iletir. */
export class Yayin {
  private dinleyiciler = new Set<Dinleyici>();

  abone(d: Dinleyici): () => void {
    this.dinleyiciler.add(d);
    return () => this.dinleyiciler.delete(d);
  }

  gonder(...olaylar: YayinOlayi[]): void {
    for (const o of olaylar) for (const d of this.dinleyiciler) {
      try {
        d(o);
      } catch {
        /* kopan bağlantı diğerlerini etkilemesin */
      }
    }
  }

  get baglantiSayisi() {
    return this.dinleyiciler.size;
  }
}

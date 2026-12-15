import type { Personel } from '@marangoz/shared';

/** Her isteğin kim tarafından, hangi cihazdan yapıldığı */
export interface Baglam {
  personel: Personel;
  cihazId: string | null;
}

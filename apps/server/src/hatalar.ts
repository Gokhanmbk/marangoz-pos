import type { ApiHatasi, Yetki } from '@marangoz/shared';

export class IsHatasi extends Error {
  constructor(
    public durumKodu: number,
    mesaj: string,
    public kod?: ApiHatasi['kod'],
    public yetki?: Yetki,
  ) {
    super(mesaj);
  }
}

export const gecersiz = (m: string) => new IsHatasi(400, m, 'GECERSIZ');
export const bulunamadi = (m: string) => new IsHatasi(404, m, 'BULUNAMADI');
export const cakisma = (m: string) => new IsHatasi(409, m, 'CAKISMA');

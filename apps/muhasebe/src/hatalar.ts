export type HataKodu = 'YETKISIZ' | 'OTURUM_GEREKLI' | 'GECERSIZ' | 'BULUNAMADI' | 'CAKISMA' | 'POS_ULASILAMIYOR' | 'AJAN_KAPALI' | 'BUTCE_DOLDU';

export class IsHatasi extends Error {
  constructor(
    public durumKodu: number,
    mesaj: string,
    public kod?: HataKodu,
  ) {
    super(mesaj);
  }
}

export const gecersiz = (m: string) => new IsHatasi(400, m, 'GECERSIZ');
export const bulunamadi = (m: string) => new IsHatasi(404, m, 'BULUNAMADI');
export const cakisma = (m: string) => new IsHatasi(409, m, 'CAKISMA');
export const yetkisiz = (m = 'Bu işlem için yetkiniz yok') => new IsHatasi(403, m, 'YETKISIZ');

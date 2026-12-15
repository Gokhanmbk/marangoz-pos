import type { MuhasebeKullanici, MuhasebeYetkisi } from '@marangoz/shared';
import { muhasebeYetkisiVar } from '@marangoz/shared';
import { yetkisiz } from './hatalar';

/** İsteği yapan: bir kullanıcı ya da (otomatik işlerde) sistem. */
export type Baglam =
  | { tur: 'kullanici'; kullanici: MuhasebeKullanici }
  | { tur: 'sistem' };

export const SISTEM: Baglam = { tur: 'sistem' };

export function yetkiGerekli(b: Baglam, yetki: MuhasebeYetkisi) {
  if (b.tur === 'sistem') return;
  if (!muhasebeYetkisiVar(b.kullanici.rol, yetki)) throw yetkisiz();
}

export const aktorId = (b: Baglam) => (b.tur === 'kullanici' ? b.kullanici.id : null);

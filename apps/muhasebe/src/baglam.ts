import type { MuhasebeKullanici, MuhasebeYetkisi } from '@marangoz/shared';
import { muhasebeYetkisiVar } from '@marangoz/shared';
import { yetkisiz } from './hatalar';

/**
 * İsteği yapan: bir kullanıcı, (otomatik işlerde) sistem ya da bir kullanıcının başlattığı Claude ajanı.
 * Claude ajanı yalnızca okuyabilir ve taslak hazırlayabilir; onaylayamaz, ayar ve kullanıcı değiştiremez.
 */
export type Baglam =
  | { tur: 'kullanici'; kullanici: MuhasebeKullanici }
  | { tur: 'sistem' }
  | { tur: 'claude'; baslatan: MuhasebeKullanici | null; calismaId: string };

export const SISTEM: Baglam = { tur: 'sistem' };

const CLAUDE_YETKILERI: MuhasebeYetkisi[] = ['defter.oku', 'defter.yaz'];

export function yetkiGerekli(b: Baglam, yetki: MuhasebeYetkisi) {
  if (b.tur === 'sistem') return;
  if (b.tur === 'claude') {
    if (!CLAUDE_YETKILERI.includes(yetki)) throw yetkisiz('Claude ajanı bu işlemi yapamaz; bir kullanıcının onayı gerekir');
    // Ajan, onu başlatan kişinin yapamayacağı bir şeyi de yapamaz (ör. müşavirin sohbetinde taslak hazırlanmaz)
    if (b.baslatan && !muhasebeYetkisiVar(b.baslatan.rol, yetki)) throw yetkisiz('Sohbeti başlatan kullanıcının bu işlem için yetkisi yok');
    return;
  }
  if (!muhasebeYetkisiVar(b.kullanici.rol, yetki)) throw yetkisiz();
}

/** Kaydı yapan kullanıcı (Claude için onu başlatan kullanıcı) */
export const aktorId = (b: Baglam) => (b.tur === 'kullanici' ? b.kullanici.id : b.tur === 'claude' ? (b.baslatan?.id ?? null) : null);

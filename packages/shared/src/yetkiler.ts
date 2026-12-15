export const ROLLER = ['garson', 'kasiyer', 'mutfak', 'yonetici'] as const;
export type Rol = (typeof ROLLER)[number];

export const ROL_ADLARI: Record<Rol, string> = {
  garson: 'Garson',
  kasiyer: 'Kasiyer',
  mutfak: 'Mutfak / Bar',
  yonetici: 'Yönetici',
};

export const YETKILER = [
  'adisyon.ac',
  'satir.ekle',
  'satir.iptal', // mutfağa gönderilmiş satırı iptal
  'ikram',
  'indirim',
  'masa.tasi',
  'odeme.al',
  'odeme.iptal',
  'vardiya.yonet',
  'kasa.hareket',
  'mutfak.gor',
  'rapor.gor',
  'yonetim',
] as const;
export type Yetki = (typeof YETKILER)[number];

export const ROL_YETKILERI: Record<Rol, readonly Yetki[]> = {
  garson: ['adisyon.ac', 'satir.ekle', 'masa.tasi', 'odeme.al', 'mutfak.gor'],
  kasiyer: [
    'adisyon.ac',
    'satir.ekle',
    'masa.tasi',
    'odeme.al',
    'vardiya.yonet',
    'kasa.hareket',
    'mutfak.gor',
    'rapor.gor',
  ],
  mutfak: ['mutfak.gor'],
  yonetici: YETKILER,
};

export function yetkisiVar(rol: Rol, yetki: Yetki): boolean {
  return ROL_YETKILERI[rol].includes(yetki);
}

/** Yetkisi olmayan personelin yönetici onayıyla yapabileceği hassas işlemler */
export const ONAYLA_YAPILABILIR: readonly Yetki[] = ['satir.iptal', 'ikram', 'indirim', 'odeme.iptal'];

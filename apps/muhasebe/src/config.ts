export const config = {
  /** Muhasebenin kendi veritabanı */
  databaseUrl: process.env.MUHASEBE_DATABASE_URL ?? 'postgres://marangoz:marangoz@localhost:5432/marangoz_muhasebe',
  /** POS veritabanı: yalnızca okunur. Ayrı, salt okuma yetkili bir kullanıcıyla bağlanılması önerilir. */
  posDatabaseUrl: process.env.POS_OKUMA_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://marangoz:marangoz@localhost:5432/marangoz',
  port: Number(process.env.MUHASEBE_PORT ?? 8090),
  host: process.env.HOST ?? '0.0.0.0',
  oturumSuresiSaat: Number(process.env.MUHASEBE_OTURUM_SURESI_SAAT ?? 12),
  webKlasoru: process.env.MUHASEBE_WEB_KLASORU,
};

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://marangoz:marangoz@localhost:5432/marangoz',
  port: Number(process.env.PORT ?? 8080),
  host: process.env.HOST ?? '0.0.0.0',
  oturumSuresiSaat: Number(process.env.OTURUM_SURESI_SAAT ?? 16),
  /** Derlenmiş web istemcisinin klasörü (varsa sunucu onu da yayınlar) */
  webKlasoru: process.env.WEB_KLASORU,
};

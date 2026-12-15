import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/migrate-cli.ts', 'src/seed-cli.ts', 'src/menu-aktar-cli.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  clean: true,
  // Ortak paket TypeScript kaynağı olarak gelir; pakete gömülür
  noExternal: ['@marangoz/shared'],
});

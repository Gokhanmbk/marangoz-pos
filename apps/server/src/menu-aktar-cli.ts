import { readFile } from 'node:fs/promises';
import { config } from './config';
import { havuzOlustur } from './db';
import { gocleriCalistir } from './migrate';
import { menuAktar } from './menu-aktar';

const dosya = process.argv[2];
if (!dosya) {
  console.error('Kullanım: pnpm menu:aktar <menu.json>');
  process.exit(1);
}
const db = havuzOlustur(config.databaseUrl);
await gocleriCalistir(db, console.log);
try {
  const ozet = await menuAktar(db, JSON.parse(await readFile(dosya, 'utf8')));
  console.log('Menü aktarıldı:', ozet);
} catch (e) {
  console.error('Aktarım yapılmadı:', (e as Error).message);
  process.exitCode = 1;
}
await db.end();

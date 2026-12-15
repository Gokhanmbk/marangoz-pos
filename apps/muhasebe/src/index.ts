import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config';
import { havuzOlustur } from './db';
import { gocleriCalistir } from './migrate';
import { uygulamaOlustur } from './app';

const db = havuzOlustur(config.databaseUrl);
await gocleriCalistir(db, console.log);
// POS veritabanına az sayıda bağlantı yeter; POS'un kendi işini yavaşlatmasın
const posDb = havuzOlustur(config.posDatabaseUrl, 3);
posDb.on('error', (e) => console.warn('POS veritabanı bağlantı hatası:', e.message));

const varsayilanWeb = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../muhasebe-web/dist');
const webKlasoru = config.webKlasoru ?? (existsSync(varsayilanWeb) ? varsayilanWeb : undefined);

const app = await uygulamaOlustur({ db, posDb, oturumSuresiSaat: config.oturumSuresiSaat, webKlasoru, log: true });
await app.listen({ port: config.port, host: config.host });

for (const sinyal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sinyal, async () => {
    await app.close();
    await Promise.all([db.end(), posDb.end()]);
    process.exit(0);
  });
}

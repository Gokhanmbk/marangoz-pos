import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config';
import { havuzOlustur } from './db';
import { gocleriCalistir } from './migrate';
import { uygulamaOlustur } from './app';
import { claudeIstemcisi } from './ajan/model';
import { yarimKalanlariKapat } from './ajan/ajanlar';

const db = havuzOlustur(config.databaseUrl);
await gocleriCalistir(db, console.log);
// POS veritabanına az sayıda bağlantı yeter; POS'un kendi işini yavaşlatmasın
const posDb = havuzOlustur(config.posDatabaseUrl, 3);
posDb.on('error', (e) => console.warn('POS veritabanı bağlantı hatası:', e.message));

const varsayilanWeb = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../muhasebe-web/dist');
const webKlasoru = config.webKlasoru ?? (existsSync(varsayilanWeb) ? varsayilanWeb : undefined);

await yarimKalanlariKapat(db);
// Claude ajanları: anahtar .env dosyasında ANTHROPIC_API_KEY olarak durur, ekrana veya veritabanına yazılmaz
const modelIstemcisi = process.env.ANTHROPIC_API_KEY?.trim() ? claudeIstemcisi() : null;
console.log(modelIstemcisi ? 'Claude ajanları hazır.' : 'ANTHROPIC_API_KEY tanımlı değil: Claude ajanları kapalı.');

const app = await uygulamaOlustur({ db, posDb, oturumSuresiSaat: config.oturumSuresiSaat, webKlasoru, log: true, modelIstemcisi });
await app.listen({ port: config.port, host: config.host });

for (const sinyal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sinyal, async () => {
    await app.close();
    await Promise.all([db.end(), posDb.end()]);
    process.exit(0);
  });
}

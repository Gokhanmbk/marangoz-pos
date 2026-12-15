import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config';
import { havuzOlustur } from './db';
import { gocleriCalistir } from './migrate';
import { uygulamaOlustur } from './app';

const db = havuzOlustur(config.databaseUrl);
await gocleriCalistir(db, console.log);

const varsayilanWeb = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
const webKlasoru = config.webKlasoru ?? (existsSync(varsayilanWeb) ? varsayilanWeb : undefined);

const app = await uygulamaOlustur({ db, oturumSuresiSaat: config.oturumSuresiSaat, webKlasoru, log: true });
await app.listen({ port: config.port, host: config.host });

for (const sinyal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sinyal, async () => {
    await app.close();
    await db.end();
    process.exit(0);
  });
}

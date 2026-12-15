import { config } from './config';
import { havuzOlustur } from './db';
import { gocleriCalistir } from './migrate';

const db = havuzOlustur(config.databaseUrl);
await gocleriCalistir(db, console.log);
await db.end();

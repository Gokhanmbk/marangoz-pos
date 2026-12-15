import { config } from './config';
import { havuzOlustur } from './db';
import { gocleriCalistir } from './migrate';
import { ornekVeriEkle } from './seed';

const db = havuzOlustur(config.databaseUrl);
await gocleriCalistir(db, console.log);
try {
  const v = await ornekVeriEkle(db);
  console.log('Örnek veri eklendi. Giriş PIN\'leri (ilk girişte değiştirin):');
  for (const [rol, p] of Object.entries(v.personel)) console.log(`  ${rol}: ${p.pin}`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
await db.end();

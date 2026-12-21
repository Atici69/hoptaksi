import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { check, summary } from './lib.mjs';

// server.js dağıtım paketinde worker.js ile yan yana bulunur; testte de geçici
// bir paket klasörü kurarak gerçek modül yükleme düzenini taklit et.
const temp = mkdtempSync(path.join(os.tmpdir(), 'herotaksi-d1-'));
copyFileSync(new URL('../natro/server.js', import.meta.url), path.join(temp, 'server.js'));
copyFileSync(new URL('../server/worker.js', import.meta.url), path.join(temp, 'worker.js'));
copyFileSync(new URL('../server/hero-trust-client.mjs', import.meta.url), path.join(temp, 'hero-trust-client.mjs'));
const { d1 } = await import(pathToFileURL(path.join(temp, 'server.js')).href);

const raw = new DatabaseSync(':memory:');
raw.exec('CREATE TABLE ledger (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
const db = d1(raw);

console.log('— Natro SQLite / D1 batch atomikliği');
let promiseCatch = false;
await db.prepare('SELECT * FROM tablo_yok').first().catch(() => { promiseCatch = true; });
check('D1 first() Promise/.catch sözleşmesini korur', promiseCatch);
raw.exec('BEGIN');
let beginRejected = false;
await db.batch([db.prepare('INSERT INTO ledger (value) VALUES (?)').bind('nested')]).catch(() => { beginRejected = true; });
raw.exec('ROLLBACK');
check('İç içe BEGIN hatası Promise rejection olur ve dış transaction korunur',
  beginRejected && raw.prepare('SELECT COUNT(*) AS n FROM ledger').get().n === 0);
let rejected = false;
try {
  await db.batch([
    db.prepare('INSERT INTO ledger (value) VALUES (?)').bind('ilk kayıt'),
    db.prepare('INSERT INTO ledger (value) VALUES (?)').bind('ikinci kayıt'),
    db.prepare('INSERT INTO tablo_yok (value) VALUES (?)').bind('hata')
  ]);
} catch (_) {
  rejected = true;
}
const afterFailure = raw.prepare('SELECT COUNT(*) AS n FROM ledger').get().n;
check('Batch içindeki bir ifade hata verirse önceki yazımlar geri alınır', rejected && afterFailure === 0,
  'başarısız transaction sonrası kayıt sayısı: ' + afterFailure);

const result = await db.batch([
  db.prepare('INSERT INTO ledger (value) VALUES (?)').bind('ödeme'),
  db.prepare('INSERT INTO ledger (value) VALUES (?)').bind('bakiye')
]);
const afterSuccess = raw.prepare('SELECT COUNT(*) AS n FROM ledger').get().n;
check('Başarılı batch tüm ifadeleri birlikte kaydeder', result.length === 2 && afterSuccess === 2,
  'başarılı transaction sonrası kayıt sayısı: ' + afterSuccess);

const parallel = await Promise.all([
  db.batch([db.prepare('INSERT INTO ledger (value) VALUES (?)').bind('eşzamanlı-1')]),
  db.batch([db.prepare('INSERT INTO ledger (value) VALUES (?)').bind('eşzamanlı-2')])
]);
const afterParallel = raw.prepare('SELECT COUNT(*) AS n FROM ledger').get().n;
check('Eşzamanlı batch çağrıları aynı SQLite bağlantısında iç içe transaction açmaz',
  parallel.every(x => x.length === 1) && afterParallel === 4,
  'eşzamanlı batch sonrası kayıt sayısı: ' + afterParallel);

raw.close();
rmSync(temp, { recursive: true, force: true });
process.exit(summary() ? 1 : 0);

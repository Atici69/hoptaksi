import { DatabaseSync } from 'node:sqlite';
import { d1 } from '../natro/server.js';
import { check, summary } from './lib.mjs';

const raw = new DatabaseSync(':memory:');
raw.exec('CREATE TABLE ledger (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
const db = d1(raw);

console.log('— Natro SQLite / D1 batch atomikliği');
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

raw.close();
process.exit(summary() ? 1 : 0);

import { DatabaseSync } from 'node:sqlite';
import { check, summary } from './lib.mjs';

function migrate(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS live_activity_devices (
    push_token TEXT PRIMARY KEY, ride_id TEXT NOT NULL, uid TEXT NOT NULL,
    role TEXT NOT NULL, bundle_id TEXT NOT NULL, lang TEXT DEFAULT 'tr',
    created INTEGER NOT NULL, updated INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_live_activity_ride ON live_activity_devices(ride_id, role)');
}

console.log('— ActivityKit push-token registry migration (isolated in-memory SQLite)');

const db = new DatabaseSync(':memory:');
migrate(db);
migrate(db);
const columns = db.prepare('PRAGMA table_info(live_activity_devices)').all().map(x => x.name);
check('Live Activity token tablosu gerekli alanlarla oluşturulur',
  ['push_token', 'ride_id', 'uid', 'role', 'bundle_id', 'lang', 'created', 'updated'].every(x => columns.includes(x)));
check('Migration tekrar çalıştırıldığında tablo korunur',
  db.prepare('PRAGMA table_info(live_activity_devices)').all().length === 8);

const insert = db.prepare(`INSERT INTO live_activity_devices
  (push_token, ride_id, uid, role, bundle_id, lang, created, updated)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
insert.run('a'.repeat(64), 'ride-1', 'pax-1', 'passenger', 'com.herotaksi.yolcu', 'tr', 1, 1);
insert.run('b'.repeat(64), 'ride-1', 'drv-1', 'driver', 'com.herotaksi.surucu', 'en', 1, 1);
check('Aynı yolculukta yolcu ve sürücünün ayrı Live Activity tokenları saklanır',
  db.prepare('SELECT COUNT(*) AS n FROM live_activity_devices WHERE ride_id = ?').get('ride-1').n === 2);

// Revocation is scoped to the authenticated user, role, ride and bundle.
db.prepare('DELETE FROM live_activity_devices WHERE ride_id = ? AND uid = ? AND role = ? AND bundle_id = ?')
  .run('ride-1', 'pax-1', 'passenger', 'com.herotaksi.yolcu');
check('Yolcu tokenı kaldırılırken sürücünün tokenı korunur',
  db.prepare('SELECT COUNT(*) AS n FROM live_activity_devices WHERE ride_id = ?').get('ride-1').n === 1
  && db.prepare('SELECT uid FROM live_activity_devices WHERE ride_id = ?').get('ride-1').uid === 'drv-1');

db.close();
process.exit(summary() ? 1 : 0);

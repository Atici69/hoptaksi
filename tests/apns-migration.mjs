import { DatabaseSync } from 'node:sqlite';
import { check, summary } from './lib.mjs';

function migrate(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS push_devices (
    device_token TEXT NOT NULL, bundle_id TEXT NOT NULL, uid TEXT NOT NULL,
    role TEXT NOT NULL, platform TEXT DEFAULT 'ios', lang TEXT DEFAULT 'tr',
    created INTEGER NOT NULL, updated INTEGER NOT NULL,
    PRIMARY KEY (device_token, bundle_id)
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_push_devices_user ON push_devices(uid, role)');
  try {
    db.exec("ALTER TABLE push_devices ADD COLUMN lang TEXT DEFAULT 'tr'");
  } catch (_) {
    // New schema already has lang; older schema receives it through ALTER TABLE.
  }
}

console.log('— APNs push_devices SQLite migration (isolated in-memory databases)');

// Upgrade path: an older table without lang already contains a real registration.
const oldDb = new DatabaseSync(':memory:');
oldDb.exec(`CREATE TABLE push_devices (
  device_token TEXT NOT NULL, bundle_id TEXT NOT NULL, uid TEXT NOT NULL,
  role TEXT NOT NULL, platform TEXT DEFAULT 'ios',
  created INTEGER NOT NULL, updated INTEGER NOT NULL,
  PRIMARY KEY (device_token, bundle_id)
)`);
oldDb.prepare(`INSERT INTO push_devices
  (device_token,bundle_id,uid,role,platform,created,updated)
  VALUES (?,?,?,?,?,?,?)`).run('a'.repeat(64), 'com.herotaksi.yolcu', 'pax-1', 'passenger', 'ios', 1, 1);
migrate(oldDb);
const upgraded = oldDb.prepare('SELECT * FROM push_devices').get();
check('Eski push_devices tablosuna lang sütunu eklenirken mevcut token kaydı korunur',
  !!upgraded && upgraded.uid === 'pax-1' && upgraded.lang === 'tr');
check('Eski tablodaki cihaz-token / bundle benzersiz anahtarı korunur',
  oldDb.prepare('PRAGMA index_list(push_devices)').all().some(x => x.unique === 1));

// Fresh install path: CREATE TABLE already includes lang; the compatibility ALTER is harmless.
const freshDb = new DatabaseSync(':memory:');
migrate(freshDb);
migrate(freshDb);
const cols = freshDb.prepare('PRAGMA table_info(push_devices)').all().map(x => x.name);
check('Yeni kurulum şeması lang sütununu tek seferde oluşturur',
  cols.includes('lang') && cols.filter(x => x === 'lang').length === 1);
check('Aynı migration tekrar çalıştırıldığında şema bozulmaz',
  freshDb.prepare('PRAGMA table_info(push_devices)').all().length === 8);

// Token refresh updates the owner and language without duplicating the same app token.
freshDb.prepare(`INSERT INTO push_devices
  (device_token,bundle_id,uid,role,platform,lang,created,updated)
  VALUES (?,?,?,?,?,?,?,?)
  ON CONFLICT(device_token,bundle_id) DO UPDATE SET
    uid=excluded.uid, role=excluded.role, platform='ios',
    lang=excluded.lang, updated=excluded.updated`)
  .run('b'.repeat(64), 'com.herotaksi.surucu', 'drv-1', 'driver', 'ios', 'tr', 2, 2);
freshDb.prepare(`INSERT INTO push_devices
  (device_token,bundle_id,uid,role,platform,lang,created,updated)
  VALUES (?,?,?,?,?,?,?,?)
  ON CONFLICT(device_token,bundle_id) DO UPDATE SET
    uid=excluded.uid, role=excluded.role, platform='ios',
    lang=excluded.lang, updated=excluded.updated`)
  .run('b'.repeat(64), 'com.herotaksi.surucu', 'drv-1', 'driver', 'ios', 'ar', 2, 3);
const refreshed = freshDb.prepare('SELECT * FROM push_devices').get();
check('Aynı cihaz tokenı yeniden kaydedildiğinde satır çoğalmaz ve dil güncellenir',
  freshDb.prepare('SELECT COUNT(*) AS n FROM push_devices').get().n === 1 && refreshed.lang === 'ar');

oldDb.close();
freshDb.close();
process.exit(summary() ? 1 : 0);

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const worker = readFileSync('server/worker.js', 'utf8');
const table = worker.match(/CREATE TABLE IF NOT EXISTS ride_queue \(([\s\S]*?)\n\s*\)/);
assert.ok(table, 'ride_queue table must exist');

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE rides (
  id TEXT PRIMARY KEY, status TEXT NOT NULL, driver_id TEXT DEFAULT '',
  dist REAL DEFAULT 0, trip_pts INTEGER DEFAULT 0, trip_km REAL DEFAULT 0,
  vehicle TEXT DEFAULT '', updated INTEGER DEFAULT 0
)`);
db.exec('CREATE TABLE ride_queue (' + table[1] + ')');
for (const name of [
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_ride_queue_driver_active ON ride_queue(driver_id) WHERE status IN ('accepted','approaching')",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_ride_queue_ride_active ON ride_queue(ride_id) WHERE status IN ('accepted','approaching')",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_ride_queue_current_active ON ride_queue(current_ride_id) WHERE status IN ('accepted','approaching')"
]) db.exec(name);

const now = Date.now();
db.prepare("INSERT INTO rides(id,status,driver_id,dist,trip_pts,trip_km,vehicle,updated) VALUES(?,?,?,?,?,?,?,?)")
  .run('current-1','riding','driver-1',10,15,8.2,'sedan',now);
db.prepare("INSERT INTO rides(id,status,driver_id,dist,trip_pts,trip_km,vehicle,updated) VALUES(?,?,?,?,?,?,?,?)")
  .run('current-2','riding','driver-2',10,12,8.4,'sedan',now);
db.prepare("INSERT INTO rides(id,status,vehicle,updated) VALUES(?,?,?,?)")
  .run('target-1','searching','sedan',now);
db.prepare("INSERT INTO rides(id,status,vehicle,updated) VALUES(?,?,?,?)")
  .run('target-2','searching','sedan',now);

const reserve = db.prepare(`INSERT OR IGNORE INTO ride_queue
  (id,driver_id,ride_id,current_ride_id,status,created,updated)
  SELECT ?,?,?,?,'accepted',?,?
  WHERE EXISTS (SELECT 1 FROM rides WHERE id=? AND status='riding' AND driver_id=? AND dist>0 AND trip_pts>0 AND trip_km>=dist*0.80)
    AND EXISTS (SELECT 1 FROM rides WHERE id=? AND status='searching' AND vehicle=? AND updated>?)
    AND NOT EXISTS (SELECT 1 FROM ride_queue WHERE driver_id=? AND status IN ('accepted','approaching'))
    AND NOT EXISTS (SELECT 1 FROM ride_queue WHERE ride_id=? AND status IN ('accepted','approaching'))
    AND NOT EXISTS (SELECT 1 FROM ride_queue WHERE current_ride_id=? AND status IN ('accepted','approaching'))`);
const args = (queueId, targetId, currentId, driverId='driver-1') =>
  [queueId,driverId,targetId,currentId,now,now,currentId,driverId,targetId,'sedan',now-30000,driverId,targetId,currentId];

assert.equal(reserve.run(...args('q-1','target-1','current-1')).changes,1,'first queue reservation succeeds');
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ride_queue WHERE ride_id='target-1' AND status='accepted'").get().n,1);
assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM rides r WHERE r.status='searching'
  AND NOT EXISTS (SELECT 1 FROM ride_queue q WHERE q.ride_id=r.id AND q.status IN ('accepted','approaching'))`).get().n,1,
  'reserved target is removed from normal dispatch');
assert.equal(db.prepare(`UPDATE rides SET status='accepted',driver_id='other-driver'
  WHERE id='target-1' AND status='searching'
  AND NOT EXISTS (SELECT 1 FROM ride_queue q WHERE q.ride_id=rides.id AND q.status IN ('accepted','approaching'))`).run().changes,0,
  'normal accept cannot steal a reserved target');
assert.equal(reserve.run(...args('q-2','target-2','current-1')).changes,0,'driver cannot reserve a second queue call');
assert.equal(reserve.run(...args('q-3','target-1','current-2','driver-2')).changes,0,'another driver cannot reserve the same target');

assert.equal(db.prepare("UPDATE rides SET status='done' WHERE id='current-1' AND status='riding' AND driver_id='driver-1'").run().changes,1);
assert.equal(db.prepare("UPDATE rides SET status='done' WHERE id='current-1' AND status='riding' AND driver_id='driver-1'").run().changes,0,
  'completion is idempotent');
assert.equal(db.prepare("UPDATE rides SET status='accepted',driver_id='driver-1' WHERE id='target-1' AND status='searching' AND vehicle='sedan'").run().changes,1,
  'queued ride activates after current ride completion');
db.prepare("UPDATE ride_queue SET status='activated' WHERE id='q-1' AND status='accepted'").run();

db.prepare("UPDATE rides SET status='riding',driver_id='driver-1',dist=10,trip_pts=10,trip_km=8.5 WHERE id='target-1'").run();
assert.equal(reserve.run(...args('q-4','target-2','target-1')).changes,1,
  'a completed queue slot can be reused for the next active trip');
db.prepare("UPDATE ride_queue SET status='cancelled',cancel_reason='passenger_cancelled' WHERE id='q-4'").run();
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ride_queue WHERE driver_id='driver-1' AND status IN ('accepted','approaching')").get().n,0,
  'passenger cancellation releases the active queue slot');

db.close();
console.log('Queued ride reservation and activation state tests passed.');

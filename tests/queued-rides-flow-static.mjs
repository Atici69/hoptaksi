import assert from 'node:assert/strict';
import fs from 'node:fs';

const worker = fs.readFileSync('server/worker.js', 'utf8');
const passenger = fs.readFileSync('index.html', 'utf8');
const driver = fs.readFileSync('sofor.html', 'utf8');

assert.match(worker, /path === '\/api\/ride\/queue\/accept' && method === 'POST'/, 'server queue acceptance endpoint exists');
assert.match(worker, /num\(current\.trip_km\) \/ num\(current\.dist\) < 0\.80/, 'server enforces the 80% progress gate');
assert.match(worker, /num\(current\.trip_pts\) > 0/, 'progress gate requires measured GPS points');
assert.match(worker, /INSERT (?:OR IGNORE )?INTO ride_queue[\s\S]*?NOT EXISTS \(SELECT 1 FROM ride_queue WHERE driver_id = \? AND status IN \('accepted','approaching'\)\)/, 'queue reservation is conditional and one-slot');
assert.match(worker, /out\.status = 'queued'[\s\S]*?out\.queue_status = 'driver_finishing_current_trip'[\s\S]*?out\.driver = null/, 'passenger receives only queue state, not driver details');
assert.match(worker, /WHERE id = \? AND driver_id = \? AND status = 'riding'[\s\S]*?completed\.meta\.changes/, 'trip completion is guarded against duplicate completion');
assert.match(worker, /UPDATE ride_queue SET status='cancelled', cancel_reason='passenger_cancelled'/, 'passenger cancellation releases queue reservation');
assert.match(worker, /path === '\/api\/ride\/queue\/cancel'[\s\S]*?cancel_reason='driver_cancelled'/, 'driver can safely release an accepted queued call');
assert.match(driver, /function cancelQueuedRide\(\)/, 'driver UI exposes a queue release action');
assert.match(driver, /data-act="queuecancel"/, 'driver queue panel includes a release control');
assert.match(worker, /UPDATE ride_queue SET status='cancelled', cancel_reason='current_ride_stale'/, 'stale current ride releases queue reservation');
assert.match(worker, /NOT EXISTS \(SELECT 1 FROM ride_queue q WHERE q\.ride_id = r\.id AND q\.status IN \('accepted','approaching'\)\)/, 'normal driver dispatch excludes reserved queued rides');
assert.match(worker, /NOT EXISTS \(SELECT 1 FROM ride_queue q WHERE q\.ride_id = rides\.id AND q\.status IN \('accepted','approaching'\)\)/, 'normal accept cannot steal a reserved queue ride');
assert.match(worker, /async function activateQueuedRide\(/, 'queued activation is isolated in a retryable helper');
assert.match(worker, /row\.status === 'done' && next === 'done'[\s\S]*?activateQueuedRide\(env, ctx, sdrv, id/, 'repeated completion retries queue activation idempotently');
assert.match(worker, /queuePassengerPush\(ctx, env, qride\.id, 'accepted'\)/, 'queued passenger is notified after activation');
assert.match(passenger, /ride\.status==='queued'[\s\S]*?S\.phase='queued'/, 'passenger UI has a queue waiting state');
assert.match(passenger, /function viewQueued\(\)/, 'passenger queue waiting screen exists');
assert.match(driver, /function pollQueueState\(\)/, 'driver polls queue state during an active ride');
assert.match(driver, /api\('\/ride\/queue\/accept'/, 'driver UI calls the queue acceptance endpoint');
assert.match(driver, /function queuePanelHtml\(\)/, 'driver UI has a separate queue panel');
console.log('Queued ride flow static checks passed.');

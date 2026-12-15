import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { check, summary } from './lib.mjs';

const worker = readFileSync(new URL('../server/worker.js', import.meta.url), 'utf8');
const table = worker.match(/CREATE TABLE IF NOT EXISTS ride_queue \(([\s\S]*?)\n\s*\)/);
const driverIndex = worker.match(/CREATE UNIQUE INDEX IF NOT EXISTS idx_ride_queue_driver_active ON ride_queue\(driver_id\) WHERE status IN \('accepted','approaching'\)/);
const rideIndex = worker.match(/CREATE UNIQUE INDEX IF NOT EXISTS idx_ride_queue_ride_active ON ride_queue\(ride_id\) WHERE status IN \('accepted','approaching'\)/);
const currentIndex = worker.match(/CREATE UNIQUE INDEX IF NOT EXISTS idx_ride_queue_current_active ON ride_queue\(current_ride_id\) WHERE status IN \('accepted','approaching'\)/);
check('Kuyruk tablosu Worker şemasında tanımlı', !!table);
check('Sürücü başına tek aktif kuyruk kaydı indeksi var', !!driverIndex);
check('Aynı çağrı iki sürücüye kuyruk olarak atanamaz', !!rideIndex);
check('Aynı mevcut yolculuğa ikinci kuyruk çağrısı bağlanamaz', !!currentIndex);
if (!table || !driverIndex || !rideIndex || !currentIndex) process.exit(summary() ? 1 : 0);

const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE rides (id TEXT PRIMARY KEY)');
db.exec('CREATE TABLE ride_queue (' + table[1] + ')');
db.exec(driverIndex[0] + ';');
db.exec(rideIndex[0] + ';');
db.exec(currentIndex[0] + ';');
db.exec("INSERT INTO rides VALUES ('current-a'),('current-b'),('next-a'),('next-b'),('next-c')");
const insert = db.prepare('INSERT INTO ride_queue(id,driver_id,ride_id,current_ride_id,status,created,updated) VALUES(?,?,?,?,?,?,?)');
insert.run('q1','driver-a','next-a','current-a','accepted',1,1);
let duplicateDriver=false, duplicateRide=false, duplicateCurrent=false;
try { insert.run('q2','driver-a','next-b','current-a','accepted',2,2); } catch (_) { duplicateDriver=true; }
try { insert.run('q3','driver-b','next-a','current-b','accepted',2,2); } catch (_) { duplicateRide=true; }
try { insert.run('q6','driver-c','next-c','current-a','accepted',2,2); } catch (_) { duplicateCurrent=true; }
check('Bir sürücü aynı anda yalnız bir bekleyen kuyruk işi alabilir', duplicateDriver);
check('Bir çağrı aynı anda yalnız bir sürücüye atanabilir', duplicateRide);
check('Aynı mevcut yolculuğa yalnız bir sonraki çağrı bağlanabilir', duplicateCurrent);
insert.run('q4','driver-b','next-b','current-b','accepted',3,3);
db.prepare("UPDATE ride_queue SET status='completed' WHERE id='q1'").run();
insert.run('q5','driver-a','next-a','current-a','accepted',4,4);
db.prepare("UPDATE ride_queue SET status='completed' WHERE id='q5'").run();
insert.run('q7','driver-c','next-c','current-a','accepted',5,5);
check('Mevcut yolculuk kapanınca yeni kuyruk bağlanabilir', db.prepare("SELECT COUNT(*) AS n FROM ride_queue WHERE current_ride_id='current-a' AND status IN ('accepted','approaching')").get().n===1);
check('Tamamlanan kuyruk kaydı sürücünün sonraki kuyruğunu engellemez',
  db.prepare("SELECT COUNT(*) AS n FROM ride_queue WHERE driver_id='driver-c' AND status IN ('accepted','approaching')").get().n===1);
db.close();
process.exit(summary() ? 1 : 0);

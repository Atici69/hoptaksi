import fs from 'node:fs';
import { check, summary } from './lib.mjs';

const worker = fs.readFileSync('server/worker.js', 'utf8');
const driver = fs.readFileSync('sofor.html', 'utf8');
const passenger = fs.readFileSync('index.html', 'utf8');
const english = fs.readFileSync('brand/i18n-en.js', 'utf8');
const arabic = fs.readFileSync('brand/i18n-ar.js', 'utf8');
const p0 = worker.indexOf('function publicRide(');
const publicRide = worker.slice(p0, worker.indexOf('async function freshCode', p0));
const s0 = worker.indexOf("if (path === '/api/ride/status'");
const statusRoute = worker.slice(s0, worker.indexOf('// --- yolcu: yolculuğu başlat', s0));
const p1 = worker.indexOf("if (path === '/api/ride/start'");
const passengerStart = worker.slice(p1, worker.indexOf('// --- yolcu: ödeme + puan', p1));

check('biniş kodu Web Crypto ile üretilir', worker.includes('crypto.getRandomValues(bytes)') && worker.includes("padStart(6, '0')"));
check('sürücü publicRide ortak alanında PIN yok', !publicRide.includes('verify: r.verify'));
check('ortak yolculuk ayrıntısı rolüne göre publicRide seçer', worker.includes('publicRide(row, isDriverOwner && !isPassengerOwner, windowMs)'));
check('PIN yalnızca yolcu publicRide yanıtına eklenir', publicRide.includes('base.verify = r.verify'));
check('yolcu ekranında biniş kodu açıkça gösterilir', passenger.includes('Biniş kodun') && passenger.includes('pickupPinValue') && passenger.includes('esc(d.code ||'));
check('yolcu arayüzü artık başlangıç endpointini çağırmaz', !passenger.includes("api('/ride/start'"));
check('yolcu modu sürücü oturum anahtarını API isteklerine eklemez', passenger.includes("if(DTOK && S.driverMode) h['x-driver-token'] = DTOK;"));
check('kabul yanıtı PIN döndürmez', !worker.includes('json({ ok: true, verify'));
check('sürücü PIN kontrolü startTrip öncesinde yapılır', statusRoute.includes('pickupPinGate(env, id, sdrv.id, suppliedPin, row.verify)') && statusRoute.indexOf('pickupPinGate(') < statusRoute.indexOf('startTrip('));
check('yanlış PIN denemeleri D1 üzerinde ortak sayaçla sınırlandırılır', worker.includes('await tooManyFails(env, key, 5)') && worker.includes('await noteFail(env, key)') && worker.includes('await clearFails(env, key)'));
check('yolcu başlangıç endpointi yolculuğu başlatmaz', passengerStart.includes('Yolculuğu yalnızca sürücü') && !passengerStart.includes('await startTrip('));
check('biniş kodu İngilizce ve Arapça sözlüklerde çevrilir', english.includes('Biniş kodun') && arabic.includes('Biniş kodun') && english.includes('Passenger pickup code') && arabic.includes('رمز صعود الراكب'));
check('sürücü arayüzü PIN ister ve sunucuya gönderir', driver.includes('id="pickupPinInput"') && driver.includes("var pinField = el('pickupPinInput')") && driver.includes('statusBody.pin = startPin'));
if (summary()) process.exitCode = 1;

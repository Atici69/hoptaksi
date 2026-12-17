import { readFileSync, existsSync } from 'node:fs';
import { check, summary } from './lib.mjs';

const worker = readFileSync(new URL('../server/worker.js', import.meta.url), 'utf8');
const driver = readFileSync(new URL('../sofor.html', import.meta.url), 'utf8');
const passenger = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../marketing/public/admin.html', import.meta.url), 'utf8');
const site = readFileSync(new URL('../marketing/public/index.html', import.meta.url), 'utf8');

console.log('— Hero Cüzdan');
check('Sürücü cüzdanı, hareket defteri ve para çekme talepleri ayrı tablolarda tutulur',
  /CREATE TABLE IF NOT EXISTS driver_wallets/.test(worker) &&
  /CREATE TABLE IF NOT EXISTS driver_wallet_tx/.test(worker) &&
  /CREATE TABLE IF NOT EXISTS driver_withdrawals/.test(worker));
check('Her günlük 03:00 kapanışı 24 saatlik dönemi kullanır ve hakedişi cüzdana aktarır',
  /cfg\.period = 'gunluk'/.test(worker) &&
  /creditPayoutToDriverWallet\(env, id\)/.test(worker) &&
  /status = 'cuzdana_aktarildi'/.test(worker));
check('Hakediş cüzdan kaydı tekil payout kimliğiyle çift yazımı engeller',
  /idx_driver_wallet_tx_payout/.test(worker) &&
  /payout_id TEXT DEFAULT ''/.test(worker));
check('Para çekiminde 10 TL masraf düşülür ve bankaya net tutar hesaplanır',
  /const id = crypto\.randomUUID\(\), txId = crypto\.randomUUID\(\), fee = 10, net = r2\(amount - fee\)/.test(worker));
check('Çekim talebi bakiyeyi yeterlilik koşuluyla düşer',
  /balance = ROUND\(balance - \?, 2\).*balance >= \?/.test(worker));
check('Mesai içi 1 saat, mesai dışı ilk iş günü 09:00 hedefi tanımlıdır',
  /hour >= 9 && hour < 17/.test(worker) &&
  /return nextBankDay\(cfg, dayStart \+ DAY\) \+ 9 \* 3600000/.test(worker));
check('Admin ödeme kuyruğu transferin dış bankacılık kanalından yapılacağını açıkça belirtir',
  /Banka transferini mevcut bankacılık kanalından yaptıktan sonra/.test(admin) &&
  /yalnızca talebi “Gönderildi” olarak kapatır; parayı bankaya otomatik göndermez/.test(admin));

console.log('— Araçlar ve belgeler');
check('Sürücü kendi araçlarını listeleyebilir ve en fazla üç araç ekleyebilir',
  /\/api\/driver\/vehicles/.test(worker) &&
  /\/api\/driver\/vehicle'/.test(worker) &&
  />= 3/.test(worker));
check('Araç belgeleri sürücüye ait araçla ilişkilendirilir ve dosya türü/boyutu doğrulanır',
  /\/api\/driver\/document/.test(worker) &&
  /image\\\\\/(jpeg\|png\|webp)/.test(worker) &&
  /data\.length > DOC_MAX/.test(worker));
check('Araç onayı ruhsat, İBB taksi ruhsatı, sigorta ve muayene belgelerini zorunlu tutar',
  /const requiredDocs = \['ruhsat','ibb_taksi_ruhsati','sigorta','muayene'\]/.test(worker));
check('Sürücü araçlar ekranında onay durumu ve belge yükleme alanı bulunur',
  /function viewVehicles\(\)/.test(driver) &&
  /data-vehdoc/.test(driver) &&
  /vehicleactivate/.test(driver));

console.log('— Bildirimler');
check('Yolcu ve sürücü bildirimleri okunduğunda sunucudan silinir',
  /DELETE FROM notifications WHERE id = \? AND uid = \?/.test(worker) &&
  /\/api\/driver\/notifications\/read/.test(worker));
check('Okunmamış bildirimler üç gün sonra temizlenir',
  /created < \?/.test(worker) &&
  /3 \* DAY/.test(worker));
check('Sürücü bildirim ekranı okunduğunda kaydı kaldırır',
  /function viewDriverNotifications\(\)/.test(driver) &&
  /function readDriverNote\(id\)/.test(driver));

console.log('— Tasarım ve açılış');
check('Sürücü menüsünde yüzen logo seçeneği kaldırılmıştır',
  !/row\('bubble'/.test(driver.slice(driver.indexOf('function merkezHtml'), driver.indexOf('function merkezOpen'))));
check('Sürücü ve yolcu açılışlarında yalnızca logo ve panel adı gösterilir',
  /Sürücü Paneli/.test(driver) && /Yolcu Paneli/.test(passenger) &&
  !/sp-road|sp-wheel|sp-slogan/.test(driver.slice(driver.indexOf('<div id="heroSplash"'), driver.indexOf('<script>', driver.indexOf('<div id="heroSplash"')))) &&
  !/sp-road|sp-wheel|sp-slogan/.test(passenger.slice(passenger.indexOf('<div id="heroSplash"'), passenger.indexOf('<script>', passenger.indexOf('<div id="heroSplash"')))));
check('Her iki native splash panel adıyla en az 1,5 saniye görünür',
  /SPLASH_MIN_MS = 1500/.test(readFileSync(new URL('../android-sofor/java/com/herotaksi/surucu/Main.java', import.meta.url), 'utf8')) &&
  /SPLASH_MIN_MS = 1500/.test(readFileSync(new URL('../android/java/com/herotaksi/yolcu/Main.java', import.meta.url), 'utf8')));
check('Kurumsal sitede yolcu ve sürücü uygulama ekran görüntüleri kullanılır',
  ['/assets/app-passenger.png','/assets/app-reserve.png','/assets/app-driver-offer.png','/assets/app-driver-res.png'].every(x => site.includes(x)) &&
  ['app-passenger.png','app-reserve.png','app-driver-offer.png','app-driver-res.png'].every(x => existsSync(new URL('../marketing/public/assets/' + x, import.meta.url))));

process.exit(summary() ? 1 : 0);

import { readFileSync, existsSync } from 'node:fs';
import { check, summary } from './lib.mjs';

const worker = readFileSync(new URL('../server/worker.js', import.meta.url), 'utf8');
const driver = readFileSync(new URL('../sofor.html', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../marketing/public/admin.html', import.meta.url), 'utf8');
const site = readFileSync(new URL('../marketing/public/index.html', import.meta.url), 'utf8');
const docs = readFileSync(new URL('../docs/hero-wallet.md', import.meta.url), 'utf8');

console.log('— Hero Cüzdan');
check('Cüzdan, hareket defteri ve çekim talepleri ayrı tablolarda tutulur',
  worker.includes('CREATE TABLE IF NOT EXISTS driver_wallets') &&
  worker.includes('CREATE TABLE IF NOT EXISTS driver_wallet_tx') &&
  worker.includes('CREATE TABLE IF NOT EXISTS driver_withdrawals'));
check('Günlük otomatik kapanış, 03:00 dönemini cüzdana aktarır',
  worker.includes("cfg.period = 'gunluk'") &&
  worker.includes('creditPayoutToDriverWallet(env, id)') &&
  worker.includes("status='cuzdana_aktarildi'"));
check('Tekil payout kimliği aynı hakedişin iki kez cüzdana yazılmasını engeller',
  worker.includes('idx_driver_wallet_tx_payout') && worker.includes('payout_id TEXT DEFAULT'));
check('Çekim talebinde 10 TL masraf düşülür; 1.500 TL talepte net 1.490 TL olur',
  worker.includes('fee = 10, net = r2(amount-fee)') && docs.includes('1.490 TL'));
check('Bakiye yeterliliği sunucuda kontrol edilir ve cüzdan negatif olamaz',
  worker.includes('balance>=?') && worker.includes('Hero Cüzdan bakiyen bu çekim için yeterli değil'));
check('Mesai içi 1 saat, mesai dışı ilk iş günü 09:00 hedefi tanımlıdır',
  worker.includes('hour >= 9 && hour < 17') && worker.includes('nextBankDay(cfg, dayStart + DAY) + 9 * 3600000'));
check('Sürücü cüzdanı ve çekim uçları bulunur',
  worker.includes('/api/driver/wallet') && worker.includes('/api/driver/wallet/withdraw'));
check('Yönetim çekim kuyruğu ve iade/ödendi uçları bulunur',
  worker.includes('/api/admin/driver-wallet/withdrawals') &&
  worker.includes('/api/admin/driver-wallet/withdrawal/paid') &&
  worker.includes('/api/admin/driver-wallet/withdrawal/reject'));
check('Sürücü ekranında bakiye, çekim, masraf ve net banka tutarı gösterilir',
  driver.includes('function viewWallet()') && driver.includes('walletwithdraw') &&
  driver.includes('Banka hesabına geçecek net tutar'));
check('Yönetim ekranı gerçek transfer yapılmadan talebi ödendi kapatmaz',
  admin.includes('parayı bankaya otomatik göndermez') && admin.includes('Hero Cüzdan para çekme talepleri'));
check('Hero Cüzdan işleyişi teknik belgede açıklanır',
  docs.includes('Günlük kapanış') && docs.includes('10 TL banka masrafı') && docs.includes('Banka transferi bu sürümde'));

console.log('— Kurumsal site');
check('Yolcu ve sürücü uygulama ekranları siteye eklenmiştir',
  ['/assets/app-passenger.png','/assets/app-reserve.png','/assets/app-driver-offer.png','/assets/app-driver-res.png'].every(x => site.includes(x)) &&
  ['app-passenger.png','app-reserve.png','app-driver-offer.png','app-driver-res.png'].every(x => existsSync(new URL('../marketing/public/assets/' + x, import.meta.url))));

process.exit(summary() ? 1 : 0);
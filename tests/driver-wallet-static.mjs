import { readFileSync } from 'node:fs';
import { check, summary } from './lib.mjs';
const worker = readFileSync(new URL('../server/worker.js', import.meta.url), 'utf8');
const driver = readFileSync(new URL('../sofor.html', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../marketing/public/admin.html', import.meta.url), 'utf8');
const cron = readFileSync(new URL('../cloudflare/app.toml', import.meta.url), 'utf8');
check('Sürücü cüzdanı ayrı ledger ve çekim kuyruğu tabloları kullanır',
  worker.includes('CREATE TABLE IF NOT EXISTS driver_wallets') &&
  worker.includes('CREATE TABLE IF NOT EXISTS driver_wallet_tx') &&
  worker.includes('CREATE TABLE IF NOT EXISTS driver_withdrawals'));
check('Günlük 03:00 kapanışı hakedişi cüzdana idempotent aktarır',
  worker.includes('async function creditPayoutToWallet') &&
  worker.includes("const dailyCfg = Object.assign({}, cfg, { period: 'gunluk' })") &&
  worker.includes("idempotency_key = ?") &&
  worker.includes("pay_method = 'cuzdan'") &&
  worker.includes("event.cron !== '0 0 * * *'") &&
  worker.includes('autoPayoutDrafts(env)') &&
  cron.includes('crons = ["*/5 * * * *", "0 0 * * *"]'));
check('Para çekmede 10 TL kesilir ve bankaya net tutar hesaplanır',
  worker.includes('const amount = Math.round(Number(body.amount) * 100) / 100, fee = 10') &&
  worker.includes('r2(amount - fee)'));
check('Banka mesai hedefi hafta içi 09.00–17.00 ve tatil takvimine göre belirlenir',
  worker.includes('function driverWithdrawalDueAt') && worker.includes('hour >= 9 && hour < 17') &&
  worker.includes('isBankDay(cfg, due)'));
check('Başarısız banka transferinde cüzdan iadesi ve ledger kaydı vardır',
  worker.includes('withdrawal-refund:') && worker.includes('withdrawal_refund'));
check('Hero Cüzdan yalnızca sürücü uygulamasında görünür',
  driver.includes('Hero Cüzdan') && driver.includes('/driver/wallet') &&
  !readFileSync(new URL('../index.html', import.meta.url), 'utf8').includes('/driver/wallet'));
check('Yönetim panelinde çekim kuyruğu ve transfer referansı girişi bulunur',
  admin.includes('walletWithdrawRows') && admin.includes('/api/admin/driver-withdrawal/paid') &&
  admin.includes('/api/admin/driver-withdrawal/failed'));
if (summary()) process.exit(1);

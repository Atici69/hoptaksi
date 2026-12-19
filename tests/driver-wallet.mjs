import { admin, mkDriver, post, get, check, summary } from './lib.mjs';

const A = await admin();
const D = await mkDriver(A, Math.floor(Date.now() % 90000), false);
const iban = 'TR330006100519786457841326';
const bank = await post('/api/admin/driver/update', {
  id: D.id, fields: { payout_method: 'iban', payout_name: 'Test Sürücü', iban: iban }
}, A);
check('sürücü için banka hesabı tanımlanır', bank.ok, JSON.stringify(bank));

const profileSave = await post('/api/driver/profile', { iban }, D.H);
check('sürücü kendi profilinden geçerli IBAN kaydedebilir', profileSave.ok && profileSave.iban === iban, JSON.stringify(profileSave));
const profileMe = await get('/api/driver/me', D.H);
check('sürücü kaydettiği IBAN bilgisini kendi profilinde tekrar görür', profileMe.ok && profileMe.driver.iban === iban);
const invalidIban = await post('/api/driver/profile', { iban: 'TR000000000000000000000000' }, D.H);
check('hatalı kontrol basamaklı IBAN reddedilir', invalidIban.status === 400);

const adj = await post('/api/admin/driver-wallet/adjust', {
  driver_id: D.id, amount: 5000, note: 'Test cüzdan açılış bakiyesi'
}, A);
check('yönetici gerekçeli cüzdan açılış bakiyesi ekleyebilir', adj.ok && adj.balance === 5000, JSON.stringify(adj));

const before = await get('/api/driver/wallet', D.H);
check('sürücü Hero Cüzdan bakiyesini ve hareketlerini görür', before.ok && before.balance === 5000);
const key = 'wallet-test-' + Date.now() + '-first';
const first = await post('/api/driver/wallet/withdraw', { amount: 1500, idempotency_key: key }, D.H);
check('1.500 TL çekimde bankaya 1.490 TL gider', first.ok && first.withdrawal.request_amount === 1500 &&
  first.withdrawal.fee_amount === 10 && first.withdrawal.transfer_amount === 1490, JSON.stringify(first));
check('çekim talebinde cüzdandan 1.500 TL rezerve edilir', first.ok && first.balance === 3500);

const duplicate = await post('/api/driver/wallet/withdraw', { amount: 1500, idempotency_key: key }, D.H);
check('aynı idempotency anahtarı ikinci kez bakiye düşürmez', duplicate.ok && duplicate.duplicate === true);
const afterDuplicate = await get('/api/driver/wallet', D.H);
check('mükerrer talep sonrası bakiye değişmez', afterDuplicate.balance === 3500);

const insufficient = await post('/api/driver/wallet/withdraw', { amount: 4000, idempotency_key: 'wallet-test-' + Date.now() + '-insufficient' }, D.H);
check('yetersiz bakiye ile çekim reddedilir', insufficient.status === 409);

const queue = await get('/api/admin/driver-withdrawals', A);
const queued = (queue.withdrawals || []).find(x => x.id === first.withdrawal.id);
check('yönetici kuyruğunda IBAN ve net transfer tutarı görünür', !!queued && queued.iban === iban && queued.transfer_amount === 1490);
const processing = await post('/api/admin/driver-withdrawal/processing', { id: first.withdrawal.id }, A);
check('yönetici talebi işlemde durumuna alabilir', processing.ok && processing.status === 'processing');
const paid = await post('/api/admin/driver-withdrawal/paid', { id: first.withdrawal.id, bank_ref: 'TEST-REF-001' }, A);
check('banka referansıyla tamamlanan talep kapanır', paid.ok && paid.status === 'paid');

const secondKey = 'wallet-test-' + Date.now() + '-second';
const second = await post('/api/driver/wallet/withdraw', { amount: 1000, idempotency_key: secondKey }, D.H);
check('kısmi çekim yapılabilir ve bankaya 990 TL gider', second.ok && second.withdrawal.transfer_amount === 990 && second.balance === 2500);
const failed = await post('/api/admin/driver-withdrawal/failed', { id: second.withdrawal.id, reason: 'Test banka reddi' }, A);
check('başarısız transfer talebi cüzdana iade edilir', failed.ok && failed.refunded === 1000, JSON.stringify(failed));
const afterRefund = await get('/api/driver/wallet', D.H);
check('başarısız transferden sonra 1.000 TL cüzdana geri gelir', afterRefund.balance === 3500);
const failedRow = (afterRefund.withdrawals || []).find(x => x.id === second.withdrawal.id);
check('başarısız talep ve nedeni cüzdan hareketlerinde görünür', !!failedRow && failedRow.status === 'failed' && failedRow.failure_reason === 'Test banka reddi');

if (summary()) process.exit(1);

// Hero Taksi · sunucu güvenlik yaması uygulayıcısı
// server/worker.js dosyasında yalnız aşağıdaki 9 hedefli değişikliği yapar.
// Her değişiklikte aranan metnin dosyada tam olarak 1 kez geçtiğini doğrular;
// beklenmeyen bir durumda HİÇBİR ŞEY yazmadan çıkar (mevcut kod bozulmaz).
//
// Not: replace işlevi ()=>neu biçiminde kullanılır; aksi hâlde metindeki $
// karakterleri ($' , $& gibi) özel anlam kazanır ve dosya bozulur.
//
// Kullanım:  node tools/guvenlik-yamasi.mjs
import fs from 'node:fs';

const FILE = 'server/worker.js';
let src = fs.readFileSync(FILE, 'utf8');
const before = src;

function rep(old, neu, label) {
  const n = src.split(old).length - 1;
  if (n !== 1) {
    console.error('DURDURULDU: "' + label + '" için ' + n + ' eşleşme bulundu (1 olmalı). Hiçbir şey yazılmadı.');
    process.exit(1);
  }
  src = src.replace(old, () => neu);
  console.log('uygulandı: ' + label);
}

// 1) PBKDF2 iterasyonu 10.000 -> 100.000 (eski kayıtlar kendi değerini taşır)
rep('const PBKDF2_ITER = 10000;',
`// Yeni şifreler için PBKDF2 iterasyonu. Eski kayıtlar kendi iterasyon değerini taşır
// (pbkdf2$iter$salt$hash), bu yüzden mevcut kullanıcıların şifreleri bozulmaz.
const PBKDF2_ITER = 100000;`, '1-pbkdf2');

// 2) Eski (düşük iterasyonlu) hash, doğru şifreyle girişte güçlendirilir
rep('function normEmail(v) {',
`// Doğru şifreyle girişte eski (düşük iterasyonlu) hash sessizce güçlendirilir.
// Hata olursa giriş akışı bozulmaz.
async function upgradeHash(env, table, id, pw, stored) {
  try {
    const it = Number(String(stored || '').split('$')[1]);
    if (!(it > 0) || it >= PBKDF2_ITER) return;
    await env.DB.prepare('UPDATE ' + table + ' SET pw = ? WHERE id = ?').bind(await hashPassword(pw), id).run();
  } catch (e) { /* yoksay */ }
}
function normEmail(v) {`, '2-upgradeHash');

// 3) Yolculuk sahipliği yardımcısı
rep('function passengerTokenOf(request, body) {',
`// Yolculuk işlemlerinde sahiplik denetimi: üyeli bir çağrıda yalnız çağrı sahibi işlem yapabilir.
// passenger_id boş olan eski/üyeliksiz kayıtlarda davranış değişmez (çalışan akış bozulmasın).
// Yetkisiz denemeler sunucu kaydına (console) yazılır.
async function rideOwnerGate(env, request, body, row, what) {
  if (!row || !row.passenger_id) return null;
  const u = await checkPassenger(env, passengerTokenOf(request, body));
  if (u && u.id === row.passenger_id) return null;
  try { console.warn('yetkisiz yolculuk işlemi:', what, row.id, request.headers.get('cf-connecting-ip') || '-'); } catch (e) {}
  return json({ ok: false, error: u ? 'Bu çağrı senin hesabına ait değil' : 'Bu çağrı için giriş yapmalısın', login: !u }, u ? 403 : 401);
}
function passengerTokenOf(request, body) {`, '3-rideOwnerGate');

// 4) Sürücü şifre değişiminde tok_ver artırılır (eski oturumlar düşer)
rep("    await env.DB.prepare('UPDATE drivers SET pw = ?, updated = ? WHERE id = ?').bind(await hashPassword(npw), Date.now(), d.id).run();\n    return json({ ok: true });",
`    // Şifre değişince tok_ver artar: eski cihazlardaki oturumlar geçersizleşir, sürücü yeni şifresiyle giriş yapar.
    await env.DB.prepare('UPDATE drivers SET pw = ?, tok_ver = COALESCE(tok_ver, 0) + 1, updated = ? WHERE id = ?').bind(await hashPassword(npw), Date.now(), d.id).run();
    return json({ ok: true, relogin: true });`, '4-surucu-sifre');

// 5) /api/ride/start sahiplik denetimi
rep(`  if (path === '/api/ride/start' && method === 'POST') {
    const id = str(body.id, 60);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);`,
`  if (path === '/api/ride/start' && method === 'POST') {
    const id = str(body.id, 60);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    const gateStart = await rideOwnerGate(env, request, body, row, 'start');
    if (gateStart) return gateStart;`, '5-start');

// 6) /api/ride/pay sahiplik denetimi
rep(`    const payment = str(body.payment, 10);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);`,
`    const payment = str(body.payment, 10);
    const row = await env.DB.prepare('SELECT * FROM rides WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: false, error: 'bulunamadı' }, 404);
    const gatePay = await rideOwnerGate(env, request, body, row, 'pay');
    if (gatePay) return gatePay;`, '6-pay');

// 7) /api/ride/cancel sahiplik denetimi
rep("    if (!row || !['scheduled', 'searching', 'accepted', 'arriving', 'arrived'].includes(row.status)) return json({ ok: false, error: 'Bu yolculuk artık iptal edilemez' }, 409);",
`    if (!row || !['scheduled', 'searching', 'accepted', 'arriving', 'arrived'].includes(row.status)) return json({ ok: false, error: 'Bu yolculuk artık iptal edilemez' }, 409);
    const gateCancel = await rideOwnerGate(env, request, body, row, 'cancel');
    if (gateCancel) return gateCancel;`, '7-cancel');

// 8) Sürücü girişinde hash güçlendirme
rep('    return jsonC({ ok: true, token: await makeDriverToken(env, d.id, d.tok_ver) }, 200, origin);',
`    await upgradeHash(env, 'drivers', d.id, pw, d.pw);
    return jsonC({ ok: true, token: await makeDriverToken(env, d.id, d.tok_ver) }, 200, origin);`, '8-surucu-giris');

// 9) Yolcu girişinde hash güçlendirme
rep('    return json({ ok: true, token: await makePassengerToken(env, u.id, u.tok_ver), passenger: publicPassenger(u) });',
`    await upgradeHash(env, 'passengers', u.id, pw, u.pw);
    return json({ ok: true, token: await makePassengerToken(env, u.id, u.tok_ver), passenger: publicPassenger(u) });`, '9-yolcu-giris');

if (src === before) {
  console.log('Değişiklik yok (yama zaten uygulanmış olabilir).');
  process.exit(0);
}
fs.writeFileSync(FILE, src);
console.log('Tamam: ' + FILE + ' güncellendi.');

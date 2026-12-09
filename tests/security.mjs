// Güvenlik: yönetici şifresi (fabrika şifresi, PBKDF2'ye geçiş), D1'de tutulan hız sınırı
// Kendi sunucusunu ayrı bir veritabanıyla açar (APP_DIR: natro/build.sh çıktısındaki app klasörü).
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { check, summary } from './lib.mjs';

const APP_DIR = process.env.APP_DIR || '/tmp/ht/app';
const PORT = 3912, B = 'http://127.0.0.1:' + PORT;
const DB = (process.env.TMPDIR || '/tmp') + '/ht-security.db';
const FACTORY = 'fabrika-test-9';
rmSync(DB, { force: true });

let srv;
async function start(env = {}) {
  srv = spawn('node', ['app.cjs'], { cwd: APP_DIR, stdio: 'ignore',
    env: { ...process.env, PORT: String(PORT), DB_PATH: DB, ADMIN_PASSWORD: '', TRIP_TEST: '1', ADMIN_FACTORY_TEST: FACTORY, ...env } });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/auth/options'); return; } catch (e) { await new Promise(r => setTimeout(r, 150)); } }
  throw new Error('sunucu açılmadı');
}
async function stop() { srv.kill(); await new Promise(r => srv.once('exit', r)); }
async function post(p, b, h = {}) {
  const r = await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}
async function get(p, h = {}) { const r = await fetch(B + p, { headers: h }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; }
const ip = n => ({ 'x-forwarded-for': '10.0.0.' + n });

try {
  await start();
  console.log('— Fabrika şifresi');
  const f = await post('/api/admin/login', { password: FACTORY }, ip(1));
  check('fabrika şifresiyle giriş "şifre değiştir" ister', f.ok && f.must_change === true && !!f.token, JSON.stringify(f));
  check('bu oturum panel verisine erişemez', (await get('/api/admin/stats', { 'x-admin-token': f.token })).status === 401);
  check('bu oturum sürücü ekleyemez', (await post('/api/admin/drivers', { name: 'x', email: 'x@x.com', password: 'sifre1234' }, { 'x-admin-token': f.token })).status === 401);
  check('fabrika şifresi yeni şifre olarak kabul edilmez', (await post('/api/admin/password', { password: FACTORY }, { 'x-admin-token': f.token })).status === 400);
  check('kısa şifre reddedilir', (await post('/api/admin/password', { password: 'kisa12345' }, { 'x-admin-token': f.token })).status === 400);
  check('yeni şifre belirlenir', (await post('/api/admin/password', { password: 'GucluSifre-2026' }, { 'x-admin-token': f.token })).ok);
  check('fabrika şifresi artık geçmez', (await post('/api/admin/login', { password: FACTORY }, ip(1))).status === 401);
  const ok = await post('/api/admin/login', { password: 'GucluSifre-2026' }, ip(1));
  check('yeni şifreyle tam yetkili giriş', ok.ok && !ok.must_change && (await get('/api/admin/stats', { 'x-admin-token': ok.token })).status === 200);
  const expOf = t => Number(String(t).split('.')[0]);
  check('normal girişte oturum 12 saat', Math.abs(expOf(ok.token) - Date.now() - 12 * 3600e3) < 60e3);
  const rem = await post('/api/admin/login', { password: 'GucluSifre-2026', remember: true }, ip(1));
  check('"açık tut" ile oturum 7 gün', rem.ok && Math.abs(expOf(rem.token) - Date.now() - 7 * 864e5) < 60e3);
  const rf = await post('/api/admin/refresh', { remember: true }, { 'x-admin-token': rem.token });
  check('oturum yenilenir ve yeni jeton çalışır', rf.ok && expOf(rf.token) >= expOf(rem.token) && (await get('/api/admin/stats', { 'x-admin-token': rf.token })).status === 200);
  check('geçersiz jetonla yenileme reddedilir', (await post('/api/admin/refresh', { remember: true }, { 'x-admin-token': '9999999999999.sahte' })).status === 401);
  const row = new DatabaseSync(DB).prepare('SELECT hash FROM admin WHERE id = 1').get();
  check('şifre PBKDF2 ile saklanır', String(row.hash).startsWith('pbkdf2$'), row.hash);

  console.log('— Eski (SHA-256) özetten geçiş');
  const legacy = createHash('sha256').update('hoptaksi-admin-v1:EskiSifre-123').digest('hex');
  new DatabaseSync(DB).prepare('UPDATE admin SET hash = ? WHERE id = 1').run(legacy);
  const l = await post('/api/admin/login', { password: 'EskiSifre-123' }, ip(2));
  check('eski özetli şifreyle giriş çalışır', l.ok && !l.must_change);
  const row2 = new DatabaseSync(DB).prepare('SELECT hash FROM admin WHERE id = 1').get();
  check('girişte PBKDF2\'ye çevrilir', String(row2.hash).startsWith('pbkdf2$'));
  check('çevrildikten sonra aynı şifre geçer', (await post('/api/admin/login', { password: 'EskiSifre-123' }, ip(2))).ok);

  console.log('— Hız sınırı veritabanında (sunucu yeniden başlasa da sürer)');
  for (let i = 0; i < 8; i++) await post('/api/admin/login', { password: 'yanlis' + i }, ip(3));
  check('8 hatalı denemeden sonra yönetici girişi kilitlenir', (await post('/api/admin/login', { password: 'EskiSifre-123' }, ip(3))).status === 429);
  check('başka adresten giriş etkilenmez', (await post('/api/admin/login', { password: 'EskiSifre-123' }, ip(4))).ok);
  await stop(); await start();
  check('yeniden başlatmadan sonra kilit sürer', (await post('/api/admin/login', { password: 'EskiSifre-123' }, ip(3))).status === 429);

  const email = 'kilit@test.com';
  await post('/api/p/register', { name: 'K', email, phone: '05550001122', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' }, ip(5));
  for (let i = 0; i < 20; i++) await post('/api/p/login', { email, password: 'yanlis' }, ip(10 + (i % 5) * 20 + i));
  check('farklı adreslerden 20 hatalı denemede hesap kilitlenir', (await post('/api/p/login', { email, password: 'yolcu1234' }, ip(200))).status === 429);
  const ip6 = ip(6);
  let last;
  for (let i = 0; i < 9; i++) last = await post('/api/auth/forgot', { kind: 'p', email: 'yok' + i + '@test.com' }, ip6);
  check('şifre yenileme isteği sınırlanır', last.status === 429);
} finally {
  if (srv) await stop();
}
process.exit(summary() ? 1 : 0);

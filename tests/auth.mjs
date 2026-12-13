// Yolcu üyeliği, şifremi unuttum (yolcu · sürücü · yönetici) ve kapalı SMS
// Sunucu MAIL_OUTBOX ile başlatılmalı; OUTBOX aynı dosyayı göstermeli.
import fs from 'node:fs';
import { get, post, check, summary, admin, mkDriver, ride, JPEG } from './lib.mjs';

const OUTBOX = process.env.OUTBOX || '/tmp/outbox.jsonl';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const notice = { kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' };
function mails(to) {
  if (!fs.existsSync(OUTBOX)) return [];
  return fs.readFileSync(OUTBOX, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
    .filter(m => m.type === 'mail' && (!to || m.to[0] === to));
}
function lastLink(to) {
  const m = mails(to).pop();
  const x = m && m.text.match(/\/sifre-yenile\?t=([0-9a-f]{64})/);
  return x ? x[1] : null;
}

console.log('— Yolcu üyeliği');
const email = 'uye' + Date.now() + '@test.com';
const phone = '0532' + String(Date.now()).slice(-7);
check('üyeliksiz çağrı açılamaz', (await post('/api/ride', ride(900))).status === 401);
check('eksik bilgiyle üye olunamaz', !(await post('/api/p/register', { name: 'A', email, phone, password: 'x', ...notice })).ok);
check('gizlilik onayı olmadan üye olunamaz', !(await post('/api/p/register', { name: 'Ali Veli', email, phone, password: 'gizli1234', terms: true, noticeVersion: '2026-12-09-v1' })).ok);
check('kullanım koşulları kabul edilmeden üye olunamaz', !(await post('/api/p/register', { name: 'Ali Veli', email, phone, password: 'gizli1234', kvkk: true, noticeVersion: '2026-12-09-v1' })).ok);
check('aydınlatma sürümü gönderilmeden üye olunamaz', !(await post('/api/p/register', { name: 'Ali Veli', email, phone, password: 'gizli1234', kvkk: true, terms: true })).ok);
const reg = await post('/api/p/register', { name: 'Ali Veli', email: email.toUpperCase(), phone: phone.replace(/^0/, '+90 '), password: 'gizli1234', ...notice });
check('e-posta + şifreyle üye olunur', reg.ok && reg.token && reg.passenger.phone === phone && reg.passenger.email === email, JSON.stringify(reg));
check('aynı e-postayla ikinci üyelik açılamaz', (await post('/api/p/register', { name: 'Ali Veli', email, phone: '05329998877', password: 'gizli1234', ...notice })).status === 409);
check('aynı telefonla ikinci üyelik açılamaz', (await post('/api/p/register', { name: 'Ali Veli', email: 'b' + email, phone, password: 'gizli1234', ...notice })).status === 409);
check('yanlış şifreyle giriş yapılamaz', (await post('/api/p/login', { email, password: 'yanlis123' })).status === 401);
const lg = await post('/api/p/login', { email, password: 'gizli1234' });
check('doğru şifreyle giriş yapılır', lg.ok && lg.token);
const P = { 'x-passenger-token': lg.token };
check('profil okunur, şifre dönmez', (await get('/api/p/me', P)).passenger.name === 'Ali Veli' && !('pw' in (await get('/api/p/me', P)).passenger));
check('sahte anahtarla profil okunamaz', (await get('/api/p/me', { 'x-passenger-token': lg.token.slice(0, -2) + 'xx' })).status === 401);
const rd = await post('/api/ride', { ...ride(901), client: 'Sahte Ad', client_phone: '05000000000' }, P);
check('üye çağrı açar', rd.ok, JSON.stringify(rd));
const A = await admin();
const drv = await mkDriver(A, 77);
await post('/api/admin/driver/photo', { id:drv.id, data:'data:image/jpeg;base64,' + JPEG }, A);
const identity = await post('/api/driver/identity/selfie', { data:JPEG, mime:'image/jpeg' }, drv.H);
const identityApproved = await post('/api/admin/driver/identity-review', { id:identity.check_id, status:'approved', note:'Auth test' }, A);
const shift = await post('/api/driver/shift/start', {}, drv.H);
check('test sürücüsünün kimliği onaylanır ve vardiyası açılır', identityApproved.ok && shift.ok, JSON.stringify({identityApproved,shift}));
const feed = await get('/api/driver/feed', drv.H);
const mine = (feed.rides || []).find(r => r.id === rd.id);
check('sürücü yolcunun üyelikteki adını görür (gönderilen ad değil)', mine && mine.client === 'Ali Veli', JSON.stringify(mine));
check('yolculuk yolcunun geçmişine düşer', (await get('/api/p/trips', P)).trips.some(t => t.id === rd.id));
await post('/api/ride/cancel', { id: rd.id });
check('profil güncellenir', (await post('/api/p/profile', { name: 'Ali Veli Can', phone }, P)).passenger.name === 'Ali Veli Can');

console.log('— Şifremi unuttum · yolcu');
const before = mails(email).length;
const f1 = await post('/api/auth/forgot', { kind: 'p', email });
check('kayıtlı e-postaya yenileme bağlantısı gider', f1.ok && mails(email).length === before + 1, JSON.stringify(f1));
const f0 = await post('/api/auth/forgot', { kind: 'p', email: 'yok' + email });
check('kayıtsız e-postada da aynı yanıt verilir (hesap var mı belli olmaz)', f0.ok && f0.message === f1.message);
const t1 = lastLink(email);
check('bağlantı uygulama adresine gider', !!t1 && mails(email).pop().text.includes('/sifre-yenile?t='));
check('bağlantı kontrol edilir', (await get('/api/auth/reset?t=' + t1)).kind === 'p');
check('kısa şifre kabul edilmez', !(await post('/api/auth/reset', { token: t1, password: 'kisa' })).ok);
check('yeni şifre belirlenir', (await post('/api/auth/reset', { token: t1, password: 'yenisifre99' })).ok);
check('bağlantı ikinci kez kullanılamaz', (await post('/api/auth/reset', { token: t1, password: 'baskasifre99' })).status === 410);
check('eski oturum kapanır', (await get('/api/p/me', P)).status === 401);
check('eski şifre çalışmaz', !(await post('/api/p/login', { email, password: 'gizli1234' })).ok);
check('yeni şifreyle giriş yapılır', (await post('/api/p/login', { email, password: 'yenisifre99' })).ok);
check('uydurma bağlantı reddedilir', (await get('/api/auth/reset?t=' + 'a'.repeat(64))).status === 410);

console.log('— Şifremi unuttum · sürücü');
const dmail = 'surucu77@test.com';
await post('/api/auth/forgot', { kind: 'd', email: dmail });
const t2 = lastLink(dmail);
check('sürücüye yenileme bağlantısı gider', !!t2 && /Sürücü/.test(mails(dmail).pop().subject));
check('sürücü bağlantısı yolcu hesabını değiştirmez', (await get('/api/auth/reset?t=' + t2)).kind === 'd');
check('sürücü yeni şifre belirler', (await post('/api/auth/reset', { token: t2, password: 'surucuyeni1' })).ok);
check('sürücünün eski oturumu kapanır', (await get('/api/driver/me', drv.H)).status === 401);
check('sürücü yeni şifreyle girer', (await post('/api/driver/login', { email: dmail, password: 'surucuyeni1' })).ok);

console.log('— Şifremi unuttum · yönetici');
const amail = 'yonetici' + Date.now() + '@test.com';
await post('/api/auth/forgot', { kind: 'a', email: amail });
check('kurtarma e-postası tanımlı değilken bağlantı gitmez', mails(amail).length === 0);
check('kurtarma e-postası yalnızca yönetici tarafından tanımlanır', (await post('/api/admin/recovery', { email: amail })).status === 401);
check('yönetici kurtarma e-postasını tanımlar', (await post('/api/admin/recovery', { email: amail }, A)).ok);
const st = await get('/api/admin/settings', A);
check('ayarlarda kurtarma e-postası ve SMS durumu görünür', st.recoveryEmail === amail && st.smsEnabled === false && st.mailReady === true, JSON.stringify(st));
check('yönetici şifresi hâlâ aynı (kurtarma e-postası şifreyi bozmaz)', !!(await post('/api/admin/login', { password: 'testpass123' })).token);
await post('/api/auth/forgot', { kind: 'a', email: amail });
const t3 = lastLink(amail);
check('yöneticiye yenileme bağlantısı gider', !!t3);
check('yönetici yeni şifre belirler', (await post('/api/auth/reset', { token: t3, password: 'yoneticiyeni1' })).ok);
check('yöneticinin eski oturumu kapanır', (await get('/api/admin/stats', A)).status === 401);
const A2 = { 'x-admin-token': (await post('/api/admin/login', { password: 'yoneticiyeni1' })).token };
check('yönetici yeni şifreyle girer', !!A2['x-admin-token']);
// diğer testler için eski şifreye dön
await post('/api/admin/password', { password: 'testpass123' }, A2);
check('yönetici şifresi geri alınır', !!(await post('/api/admin/login', { password: 'testpass123' })).token);

console.log('— SMS (kapalı)');
check('SMS ile giriş kapalı görünür', (await get('/api/auth/options')).sms === false);
const sms = await post('/api/p/sms/send', { phone });
check('SMS kodu istenince gönderilmez, "kapalı" denir', sms.status === 503 && sms.sms === false);
const A3 = await admin();
check('sağlayıcı yokken SMS panelden açılamaz', !(await post('/api/admin/sms', { enabled: true }, A3)).ok);

process.exit(summary() ? 1 : 0);

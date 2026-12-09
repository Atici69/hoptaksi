// SMTP ile e-posta gönderimi (örn. Natro Kurumsal E-posta). Sahte SMTP sunucusu SMTP_TEST_PORT'ta dinler;
// sunucu TRIP_TEST=1 SMTP_TEST_PORT=<aynı port> ile başlatılmalı (yerel soket taklidi, TLS'siz).
import net from 'node:net';
import { get, post, check, summary, admin } from './lib.mjs';
const PORT = Number(process.env.SMTP_TEST_PORT || 2525);
const USER = 'noreply@herotaksi.com.tr', PASS = 'Gizli-Sifre-123';
const got = [];   // alınan iletiler
const srv = net.createServer(sock => {
  let buf = '', stage = 'cmd', authStep = 0, msg = { auth: [], rcpt: [] };
  const say = l => sock.write(l + '\r\n');
  say('220 sahte.kurumsaleposta.com ESMTP');
  sock.on('data', d => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      if (stage === 'data') {
        const end = buf.indexOf('\r\n.\r\n');
        if (end < 0) return;
        msg.data = buf.slice(0, end); buf = buf.slice(end + 5); stage = 'cmd'; got.push(msg); msg = { auth: [], rcpt: [] };
        say('250 2.0.0 Ok: queued'); continue;
      }
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (authStep === 1) { msg.auth.push(Buffer.from(line, 'base64').toString()); authStep = 2; say('334 UGFzc3dvcmQ6'); continue; }
      if (authStep === 2) {
        const p = Buffer.from(line, 'base64').toString(); authStep = 0;
        say(msg.auth[0] === USER && p === PASS ? '235 2.7.0 Authentication successful' : '535 5.7.8 Authentication failed'); continue;
      }
      const up = line.toUpperCase();
      if (up.startsWith('EHLO')) { sock.write('250-sahte.kurumsaleposta.com\r\n250-AUTH LOGIN PLAIN\r\n250 8BITMIME\r\n'); }
      else if (up === 'AUTH LOGIN') { authStep = 1; say('334 VXNlcm5hbWU6'); }
      else if (up.startsWith('MAIL FROM:')) { msg.from = line.slice(10); say('250 2.1.0 Ok'); }
      else if (up.startsWith('RCPT TO:')) { msg.rcpt.push(line.slice(8)); say('250 2.1.5 Ok'); }
      else if (up === 'DATA') { stage = 'data'; say('354 End data with <CR><LF>.<CR><LF>'); }
      else if (up === 'QUIT') { say('221 Bye'); sock.end(); }
      else say('502 Komut tanınmadı');
    }
  });
  sock.on('error', () => {});
});
await new Promise(r => srv.listen(PORT, '127.0.0.1', r));

const A = await admin();
console.log('— Yetki');
check('oturumsuz ayar okunamaz', (await get('/api/admin/mail')).status === 401);
check('oturumsuz ayar yazılamaz', (await post('/api/admin/mail', { host: 'mail.kurumsaleposta.com' })).status === 401);

console.log('— Doğrulama');
const cfg = { host: 'mail.kurumsaleposta.com', port: 465, user: USER, pass: PASS, from_name: 'HeroTaksi', test_to: 'yonetici@herotaksi.com.tr' };
check('geçersiz sunucu reddedilir', (await post('/api/admin/mail', { ...cfg, host: 'yok' }, A)).status === 400);
check('25 portu reddedilir', (await post('/api/admin/mail', { ...cfg, port: 25 }, A)).status === 400);
check('kullanıcı tam adres olmalı', (await post('/api/admin/mail', { ...cfg, user: 'noreply' }, A)).status === 400);
const bad = await post('/api/admin/mail', { ...cfg, pass: 'yanlis' }, A);
check('yanlış şifrede kaydedilmez, nedeni söylenir', bad.status === 400 && /şifre/i.test(bad.error) && /kaydedilmedi/.test(bad.error), bad.error);
check('yanlış denemeden sonra e-posta kapalı', (await get('/api/admin/mail', A)).ready === false);

console.log('— Kaydet ve gönder');
const n0 = got.length;
const ok = await post('/api/admin/mail', cfg, A);
check('deneme e-postası gider, ayar kaydedilir', ok.ok && ok.sentTo === 'yonetici@herotaksi.com.tr', JSON.stringify(ok));
const m = got[n0];
check('SMTP: gönderen ve alıcı doğru', m && m.from === '<' + USER + '>' && m.rcpt[0] === '<yonetici@herotaksi.com.tr>', JSON.stringify(m && { f: m.from, r: m.rcpt }));
check('MIME: Türkçe konu kodlu, HTML ve düz metin var', m && /Subject: =\?UTF-8\?B\?/.test(m.data) && /multipart\/alternative/.test(m.data) && /text\/html/.test(m.data) && /From: HeroTaksi <noreply@herotaksi\.com\.tr>/.test(m.data));
const subj = m && Buffer.from(m.data.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)[1], 'base64').toString();
check('konu doğru çözülür', subj === 'HeroTaksi · e-posta gönderimi deneme', subj);
const st = await get('/api/admin/mail', A);
check('panel durumu: açık, şifre geri gönderilmez', st.ready === true && st.mailReady === true && st.smtp.user === USER && !('pass' in st.smtp) && !JSON.stringify(st).includes(PASS));
check('yolcu uygulaması e-postayı açık görür', (await get('/api/auth/options')).mail === true);
const again = await post('/api/admin/mail', { ...cfg, pass: '', from_name: 'Hero Taksi' }, A);
check('şifre boş bırakılınca kayıtlı şifre kullanılır', again.ok, JSON.stringify(again));

console.log('— Şifre yenileme e-postası');
const pmail = 'smtpyolcu' + Date.now() + '@test.com';
await post('/api/p/register', { email: pmail, password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1', terms: true, noticeVersion: '2026-12-09-v1' });
const n1 = got.length;
check('"şifremi unuttum" isteği alınır', (await post('/api/auth/forgot', { kind: 'p', email: pmail })).ok);
for (let i = 0; i < 20 && got.length === n1; i++) await new Promise(r => setTimeout(r, 100));
const rm = got[n1];
const body = rm ? Buffer.from((rm.data.split('Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1] || '').split('--')[0].replace(/\s/g, ''), 'base64').toString() : '';
check('yenileme e-postası yolcuya SMTP ile gider, bağlantı içerir', rm && rm.rcpt[0] === '<' + pmail + '>' && /sifre-yenile/.test(body), body.slice(0, 120));

console.log('— Kaldır');
check('ayar kaldırılır', (await post('/api/admin/mail', { clear: true }, A)).ok && (await get('/api/admin/mail', A)).ready === false);

srv.close();
process.exit(summary() ? 1 : 0);

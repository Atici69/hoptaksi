// Yolcu ↔ sürücü uygulama içi sesli arama (WebRTC sinyali): yetki, arama penceresi, çalma / cevap / kapatma, meşgul, süre aşımı.
import { get, post, check, summary, ride, admin } from './lib.mjs';
const T = Date.now();
const A = await admin();
async function driver(n) {
  const email = 'arama' + n + T + '@test.com';
  const d = await post('/api/admin/drivers', { name: 'Arama Sürücü ' + n, email, password: 'sifre1234' }, A);
  await post('/api/admin/vehicle', { driver_id: d.id, plate: '34 AR ' + (100 + n), class: 'standart' }, A);
  return { id: d.id, H: { 'x-driver-token': (await post('/api/driver/login', { email, password: 'sifre1234' })).token } };
}
async function member(tag) {
  const r = await post('/api/p/register', { email: 'arama' + tag + T + '@test.com', password: 'yolcu1234', kvkk: true, terms: true, noticeVersion: '2026-12-09-v1' });
  return { 'x-passenger-token': r.token };
}
const SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
const P = await member('p'), X = await member('x'), D = await driver(1), D2 = await driver(2);
const r = await post('/api/ride', ride(710), P);

console.log('— Arama penceresi ve yetki');
check('kabulden önce aranamaz', (await post('/api/call/start', { id: r.id, as: 'p', sdp: SDP }, P)).status === 409);
await post('/api/ride/accept', { id: r.id }, D.H);
check('başka yolcu arayamaz', (await post('/api/call/start', { id: r.id, sdp: SDP }, X)).status === 403);
check('başka sürücü arayamaz', (await post('/api/call/start', { id: r.id, sdp: SDP }, D2.H)).status === 403);
check('anahtarsız arama sunucusu alınamaz', (await get('/api/call/ice?id=' + r.id)).status === 403);
const ice = await get('/api/call/ice?id=' + r.id + '&as=p', P);
check('arama sunucuları (STUN) verilir', ice.ok && Array.isArray(ice.iceServers) && ice.iceServers.length > 0, JSON.stringify(ice));
check('geçersiz teklif reddedilir', (await post('/api/call/start', { id: r.id, as: 'p', sdp: 'merhaba' }, P)).status === 400);

console.log('— Sürücü yolcuyu arar, yolcu cevaplar, kapatır');
const s1 = await post('/api/call/start', { id: r.id, as: 'd', sdp: SDP }, D.H);
check('sürücü arar', s1.ok && s1.call.status === 'ringing' && s1.call.from === 'd', JSON.stringify(s1));
const pr = (await get('/api/ride?id=' + r.id)).ride;
check('yolculuk kaydında çalan arama görünür (içerik yok)', pr.call && pr.call.id === s1.call.id && pr.call.status === 'ringing' && pr.call.from === 'd' && !JSON.stringify(pr).includes('v=0'), JSON.stringify(pr.call));
check('yolcu aynı anda arayamaz (meşgul)', (await post('/api/call/start', { id: r.id, as: 'p', sdp: SDP }, P)).busy === true);
const gp = await get('/api/call?id=' + r.id + '&as=p&call=' + s1.call.id, P);
check('aranan teklifi alır', gp.ok && gp.call.offer === SDP && gp.call.answer === undefined, JSON.stringify(gp));
const gd0 = await get('/api/call?id=' + r.id + '&as=d&call=' + s1.call.id, D.H);
check('arayan kendi teklifini geri almaz', gd0.ok && gd0.call.offer === undefined);
check('arayan kendi aramasını cevaplayamaz', (await post('/api/call/answer', { id: r.id, as: 'd', call: s1.call.id, sdp: SDP }, D.H)).status === 400);
const an = await post('/api/call/answer', { id: r.id, as: 'p', call: s1.call.id, sdp: SDP }, P);
check('yolcu cevaplar', an.ok && an.call.status === 'active', JSON.stringify(an));
check('ikinci kez cevaplanamaz', (await post('/api/call/answer', { id: r.id, as: 'p', call: s1.call.id, sdp: SDP }, P)).status === 409);
const gd = await get('/api/call?id=' + r.id + '&as=d&call=' + s1.call.id, D.H);
check('arayan cevabı alır', gd.ok && gd.call.status === 'active' && gd.call.answer === SDP);
check('görüşme yolculuk kaydında "active"', (await get('/api/ride?id=' + r.id)).ride.call.status === 'active');
const e1 = await post('/api/call/end', { id: r.id, as: 'p', call: s1.call.id }, P);
check('yolcu kapatır', e1.ok && e1.call.status === 'ended');
check('karşı taraf bittiğini görür', (await get('/api/call?id=' + r.id + '&as=d&call=' + s1.call.id, D.H)).call.status === 'ended');

console.log('— Reddetme ve vazgeçme');
const s2 = await post('/api/call/start', { id: r.id, as: 'p', sdp: SDP }, P);
check('yolcu sürücüyü arar', s2.ok && s2.call.from === 'p');
const e2 = await post('/api/call/end', { id: r.id, as: 'd', call: s2.call.id, reason: 'decline' }, D.H);
check('sürücü reddeder → reddedildi', e2.call.status === 'declined');
const s3 = await post('/api/call/start', { id: r.id, as: 'p', sdp: SDP }, P);
const e3 = await post('/api/call/end', { id: r.id, as: 'p', call: s3.call.id }, P);
check('arayan çalarken vazgeçer → cevapsız arama', e3.call.status === 'missed');
check('başka yolcu kapatamaz', (await post('/api/call/end', { id: r.id, call: s3.call.id }, X)).status === 403);

console.log('— Yolculuk başlayınca');
const s4 = await post('/api/call/start', { id: r.id, as: 'd', sdp: SDP }, D.H);
await post('/api/ride/status', { id: r.id, status: 'riding' }, D.H);
const g4 = await get('/api/call?id=' + r.id + '&as=p&call=' + s4.call.id, P);
check('yolcu araca binince çalan arama düşer', g4.call.status === 'missed', JSON.stringify(g4.call));
const s5 = await post('/api/call/start', { id: r.id, as: 'd', sdp: SDP }, D.H);
check('yolculuk sırasında aranamaz', s5.status === 409 && /başladı/.test(s5.error), JSON.stringify(s5));

console.log('— Hız sınırı');
{
  const P2 = await member('hiz'), D3 = await driver(3);
  const r2 = await post('/api/ride', ride(711), P2);
  await post('/api/ride/accept', { id: r2.id }, D3.H);
  let lim = 0;
  for (let i = 0; i < 12; i++) {
    const s = await post('/api/call/start', { id: r2.id, as: 'p', sdp: SDP }, P2);
    if (s.status === 429) lim++;
    else if (s.ok) await post('/api/call/end', { id: r2.id, as: 'p', call: s.call.id }, P2);
  }
  check('10 dakikada 8 aramadan fazlası engellenir', lim > 0, lim);
}

process.exit(summary() ? 1 : 0);

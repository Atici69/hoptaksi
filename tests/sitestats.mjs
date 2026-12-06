// Site sayacı: sayfa görüntüleme, günlük tekil ziyaretçi, botların sayılmaması, APK indirme sayımı ve panel özeti
import { get, check, summary, admin, B } from './lib.mjs';
const A = await admin();
const T = Date.now();
const UA_AND = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 t' + T;
const UA_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 t' + T;
const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1 t' + T;
const beacon = (ua, b) => fetch(B + '/api/stat', { method: 'POST', headers: { 'content-type': 'text/plain', 'user-agent': ua, origin: 'https://herotaksi.com.tr' }, body: JSON.stringify(b) });
const before = (await get('/api/admin/site-stats?days=1', A)).totals;

const r = await beacon(UA_AND, { p: '/', r: 'https://www.google.com/search?q=hero+taksi', l: 'tr-TR' });
check('sayaç 204 döner, site kökenine izin verir', r.status === 204 && r.headers.get('access-control-allow-origin') === 'https://herotaksi.com.tr');
await beacon(UA_AND, { p: '/surucu-ol', r: 'https://herotaksi.com.tr/' });
await beacon(UA_WIN, { p: '/', u: 'instagram' });
await beacon(UA_IOS, { p: '/taksi-ucreti-hesaplama' });
await beacon('Googlebot/2.1 (+http://www.google.com/bot.html)', { p: '/' });
await beacon(UA_WIN, { p: 'javascript:alert(1)' });

const dl = await fetch(B + '/herotaksi.apk?k=site', { headers: { 'user-agent': UA_AND } });
const buf = await dl.arrayBuffer();
check('APK iner (dosya + doğru ad)', dl.status === 200 && buf.byteLength > 50000 && /herotaksi\.apk/.test(dl.headers.get('content-disposition') || ''), dl.status + ' ' + buf.byteLength);
await fetch(B + '/herotaksi.apk', { headers: { 'user-agent': UA_AND, range: 'bytes=1000-' } }).then(x => x.arrayBuffer());
await fetch(B + '/herotaksi.apk?k=site', { headers: { 'user-agent': UA_AND } }).then(x => x.arrayBuffer());
const old = await fetch(B + '/hoptaksi-sofor.apk', { headers: { 'user-agent': UA_IOS } });
await old.arrayBuffer();
check('eski bağlantı sürücü APK\'sını verir', old.status === 200 && /herotaksi-surucu\.apk/.test(old.headers.get('content-disposition') || ''));
await fetch(B + '/herotaksi-surucu.apk?k=qr', { headers: { 'user-agent': 'Wget/1.21' } }).then(x => x.arrayBuffer());

const s = await get('/api/admin/site-stats?days=1', A);
const t = s.totals, d = k => (t[k] || 0) - (before[k] || 0);
check('yönetici girişi olmadan veri yok', (await get('/api/admin/site-stats')).status === 401);
check('4 sayfa görüntüleme (bot ve geçersiz sayfa sayılmaz)', d('views') === 4, JSON.stringify(t));
check('3 farklı kişi', d('visitors') === 3);
check('2 indirme: tekrar ve parça istekleri sayılmaz, wget sayılmaz', d('downloads') === 2 && d('dl_yolcu') === 1 && d('dl_surucu') === 1, JSON.stringify(t));
check('indiren 2 kişi', d('downloaders') === 2);
check('siteye girip indiren kişi sayılır', t.converted >= 2);
check('kaynaklar: google, instagram, doğrudan', ['google.com', 'instagram', 'doğrudan'].every(k => s.sources.some(x => x.k === k)), JSON.stringify(s.sources));
check('cihaz ve işletim sistemi', s.devices.some(x => x.k === 'mobil') && s.devices.some(x => x.k === 'masaüstü') && s.os.some(x => x.k === 'iOS'));
check('indirme kaynağı (site, doğrudan)', s.dl_via.some(x => x.k === 'site') && s.dl_via.some(x => x.k === 'dogrudan'), JSON.stringify(s.dl_via));
const me = s.visitors.find(v => v.views === 2 && v.dl === 'yolcu');
check('ziyaretçi listesinde kişi: 2 sayfa + yolcu indirmesi, Android', me && me.os === 'Android' && /surucu-ol/.test(me.pages) && me.vh.length === 6, JSON.stringify(s.visitors.slice(0, 3)));
check('günlük seri bugünü içerir', s.daily.length >= 1 && s.daily[s.daily.length - 1].day === s.from);
process.exit(summary() ? 1 : 0);

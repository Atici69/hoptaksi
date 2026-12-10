// Dil seçeneği: Türkçe olduğu gibi kalır; English ve العربية (sağdan sola) ekranı çevirir.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import vm from 'node:vm';
const B = process.env.B || 'http://127.0.0.1:3911';
const steps = []; const ok = (n, c, info = '') => { steps.push(!!c); console.log((c ? '  ✓ ' : '  ✗ ') + n + (c ? '' : '  → ' + info)); };

// 1) sözlükler: aynı anahtarlar, boş çeviri yok, kalıplar derlenir
const load = l => { const w = {}; vm.runInNewContext(fs.readFileSync(new URL('../brand/i18n-' + l + '.js', import.meta.url), 'utf8'), { window: w }); return w; };
const core = fs.readFileSync(new URL('../brand/i18n.js', import.meta.url), 'utf8');
const detectBody = (core.match(/function detect\(\) \{([\s\S]*?)\n  \}/) || [])[1] || '';
ok('kayıtlı dil yoksa Türkçe varsayılan; cihaz dili otomatik seçilmez', !/navigator\.(languages|language)/.test(detectBody) && /return 'tr';/.test(detectBody));
const core = fs.readFileSync(new URL('../brand/i18n.js', import.meta.url), 'utf8');
const detectBody = (core.match(/function detect\(\) \{([\s\S]*?)\n  \}/) || [])[1] || '';
ok('kayıtlı dil yoksa Türkçe varsayılan; cihaz dili otomatik seçilmez', !/navigator\.(languages|language)/.test(detectBody) && /return 'tr';/.test(detectBody));
const en = load('en'), ar = load('ar');
const ek = Object.keys(en.HERO_I18N.en), ak = Object.keys(ar.HERO_I18N.ar);
ok('sözlükler aynı anahtarları taşır (' + ek.length + ')', ek.length > 1000 && ek.length === ak.length && ek.every(k => k in ar.HERO_I18N.ar));
ok('boş çeviri yok', ek.every(k => en.HERO_I18N.en[k] && ar.HERO_I18N.ar[k]));
let rxOk = true; for (const [p] of en.HERO_I18N_RX.en) { try { new RegExp(p, 'g'); } catch (e) { rxOk = false; } }
ok('kalıplar derlenir', rxOk && en.HERO_I18N_RX.en.length === ar.HERO_I18N_RX.ar.length);

// 2) tarayıcıda: yolcu ve sürücü uygulaması üç dilde
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9334', '--user-data-dir=/tmp/cdp-i18n', '--window-size=390,844', '--lang=en-US', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:9334/json/version'); break; } catch (e) { await sleep(500); } }
let id = 0;
async function open(url) {
  const t = await (await fetch('http://127.0.0.1:9334/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); const pend = {}; const errs = [];
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
    if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description?.split('\n')[0]); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url }); await sleep(3000);
  const ev = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true })).result?.result?.value;
  const r = { text: await ev('document.body.innerText'), lang: await ev('document.documentElement.lang'), dir: await ev('document.documentElement.dir'), title: await ev('document.title'), errs };
  ws.close(); return r;
}
try {
  const tr = await open(B + '/?lang=tr');
  ok('Türkçe: ekran değişmez', /Ana sayfa/.test(tr.text) && tr.dir !== 'rtl' && tr.lang === 'tr', tr.text.slice(0, 120));
  const e1 = await open(B + '/?lang=en');
  ok('English: yolcu ekranı çevrilir', /Home/.test(e1.text) && !/Ana sayfa/.test(e1.text) && e1.lang === 'en', e1.text.slice(0, 160));
  const a1 = await open(B + '/?lang=ar');
  ok('العربية: sağdan sola ve çevrilmiş', a1.dir === 'rtl' && /الرئيسية/.test(a1.text) && !/Ana sayfa/.test(a1.text), a1.dir + ' ' + a1.text.slice(0, 160));
  const d1 = await open(B + '/sofor?lang=en');
  ok('English: sürücü girişi çevrilir', /Driver login/.test(d1.text), d1.text.slice(0, 160));
  const d2 = await open(B + '/sofor?lang=ar');
  ok('العربية: sürücü girişi çevrilir', /دخول السائق/.test(d2.text) && d2.dir === 'rtl', d2.text.slice(0, 160));
  const k1 = await open(B + '/kampanyalar.html?lang=en');
  ok('English: kampanyalar sayfası çevrilir', /Campaigns/.test(k1.text) && /Campaigns/.test(k1.title), k1.title);
  const all = [tr, e1, a1, d1, d2, k1].flatMap(x => x.errs);
  ok('sayfa hatası yok', all.length === 0, all.join(' | '));
} catch (e) { ok('çalıştı', false, e.message); }
chrome.kill();
const bad = steps.filter(x => !x).length;
console.log(bad ? '\n' + bad + ' adım başarısız' : '\nDil seçeneği: tüm adımlar geçti (' + steps.length + ')');
process.exit(bad ? 1 : 0);

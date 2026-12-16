// Live Google Maps smoke test. Run after the Worker secret is configured and the app is deployed.
// The API key is inspected only for presence and is never printed or copied into logs.
import { spawn } from 'node:child_process';

const base = (process.env.HERO_MAPS_LIVE_URL || 'https://app.herotaksi.com.tr').replace(/\/+$/, '');
const fail = (message, code = 1) => { console.error(message); process.exit(code); };

const configResponse = await fetch(base + '/api/maps-config', {
  headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(15000)
}).catch(e => fail('BLOCKED: maps-config endpoint unreachable (' + e.message + ')', 2));
if (!configResponse.ok) fail('BLOCKED: /api/maps-config returned HTTP ' + configResponse.status + '. Configure the Worker secret and deploy before this smoke test.', 2);
const config = await configResponse.json().catch(() => null);
if (!config || config.ok !== true || typeof config.key !== 'string' || !config.key.trim()) {
  fail('BLOCKED: /api/maps-config did not return a configured key. The key value was not logged.', 2);
}
const pageResponse = await fetch(base + '/', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
if (!pageResponse.ok) fail('Live app returned HTTP ' + pageResponse.status);
const html = await pageResponse.text();
if (!html.includes('brand/google-maps-loader.js')) fail('Live HTML does not include the Google Maps loader.');
if (/leaflet@|maplibre-gl@|tile\.openstreetmap\.org|tiles\.openfreemap\.org/i.test(html)) fail('Live HTML still references a legacy map provider.');

const chromeBin = process.env.CHROME || 'google-chrome';
const chrome = spawn(chromeBin, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist',
  '--remote-debugging-port=9334', '--user-data-dir=/tmp/hero-maps-live-smoke',
  '--window-size=390,844', 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
chrome.stderr.on('data', d => { stderr += String(d).slice(-2000); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let version = null;
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch('http://127.0.0.1:9334/json/version', { signal: AbortSignal.timeout(1000) });
    if (r.ok) { version = await r.json(); break; }
  } catch {}
  await sleep(250);
}
if (!version) { chrome.kill(); fail('Chrome did not start for live Maps smoke test. ' + stderr.slice(-500)); }

let tab;
try {
  const created = await fetch('http://127.0.0.1:9334/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' });
  tab = await created.json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome DevTools connection timed out')), 10000);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('Chrome DevTools connection failed')); };
  });
  let seq = 0;
  const pending = new Map();
  let authError = '';
  ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.consoleAPICalled') {
      const args = msg.params.args || [];
      const value = args.map(x => x.value || x.description || '').join(' ');
      if (/RefererNotAllowedMapError|BillingNotEnabledMapError|ApiNotActivatedMapError|Google Maps.*(auth|authorization)/i.test(value)) authError = 'Google Maps authorization/API configuration error detected.';
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const value = msg.params.exceptionDetails && msg.params.exceptionDetails.text || '';
      if (/Google Maps|heroGoogleMaps/i.test(value)) authError = value;
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 10000);
    pending.set(id, msg => { clearTimeout(timer); msg.error ? reject(new Error(method + ' failed')) : resolve(msg); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Log.enable');
  await send('Page.navigate', { url: base + '/' });
  let state = null;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const result = await send('Runtime.evaluate', {
      expression: "JSON.stringify({ready:!!(window.L && window.google && google.maps && google.maps.Map && document.querySelector('.gm-style')),error:window.__heroMapsError||''})",
      returnByValue: true
    });
    try { state = JSON.parse(result.result.result.value); } catch {}
    if (authError || (state && state.error) || (state && state.ready)) break;
  }
  ws.close();
  if (authError) fail(authError);
  if (!state || !state.ready) fail('Google Maps loader did not create a live map. ' + (state && state.error ? state.error : 'No ready signal within 30 seconds.'));
  console.log('PASS: live /api/maps-config is configured; real Google Maps loader, callback and map DOM are ready. API key value was not logged.');
} catch (error) {
  fail('Live Google Maps smoke test failed: ' + error.message);
} finally {
  try { chrome.kill(); } catch {}
}

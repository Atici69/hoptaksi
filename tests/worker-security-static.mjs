// Cloudflare Worker yönetici kimlik doğrulaması için statik regresyon kontrolleri.
import { readFileSync } from 'node:fs';
import { check, summary } from './lib.mjs';

const worker = readFileSync(new URL('../server/worker.js', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../marketing/public/admin.html', import.meta.url), 'utf8');

console.log('— Cloudflare Worker yönetici token aktarımı');
check('Yönetici API genel geçidi tokenı yalnızca x-admin-token başlığından alır',
  /const atoken = request\.headers\.get\('x-admin-token'\) \|\| ''/.test(worker) &&
  !/request\.headers\.get\('x-admin-token'\) \|\| body\.token \|\| url\.searchParams\.get\('token'\)/.test(worker));
check('Yönetici istatistik uç noktası URL tokenını kabul etmez',
  /if \(path === '\/api\/admin\/stats' && method === 'GET'\) \{\s*const token = request\.headers\.get\('x-admin-token'\) \|\| ''/.test(worker));
check('Yönetici ayar uç noktası URL tokenını kabul etmez',
  /if \(path === '\/api\/admin\/settings' && method === 'GET'\) \{\s*const token = request\.headers\.get\('x-admin-token'\) \|\| ''/.test(worker));
check('Yönetici şifre uç noktası gövde tokenını kabul etmez',
  /checkToken\(env, request\.headers\.get\('x-admin-token'\), true\)/.test(worker) &&
  !/checkToken\(env, body\.token \|\| request\.headers\.get\('x-admin-token'\), true\)/.test(worker));
check('Yönetim paneli kurulum tokenını başlıkta gönderir',
  /headers:\s*\{[^}]*'x-admin-token': SETUP_TOKEN/.test(admin) &&
  !/JSON\.stringify\(\{token:\s*SETUP_TOKEN/.test(admin));
check('Yönetim paneli şifre değiştirme tokenını başlıkta gönderir',
  /'x-admin-token': TOKS\.get\(\) \|\| ''/.test(admin) &&
  !/JSON\.stringify\(\{token:\s*TOKS\.get\(\)/.test(admin));

check('Geçersiz GPS doğruluğu reddedilir',
  /if \(!Number\.isFinite\(acc\) \|\| acc < 0\) return json\(\{ ok: false, error: 'konum doğruluğu geçersiz' \}, 400\)/.test(worker));
check('GPS doğruluğu 150 metreyi aşarsa koordinat yazılmaz',
  /if \(acc > 150\) return json\(\{ ok: true, ignored: true, reason: 'accuracy' \}\)/.test(worker));

process.exit(summary() ? 1 : 0);

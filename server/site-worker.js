/* HeroTaksi · herotaksi.com.tr ve demo.herotaksi.com.tr (statik dosyalar + demo kapısı)

   herotaksi.com.tr / www  → herkese "Yakında" sayfası (_yakinda/). Yasal sayfalar açık kalır.
                             /admin.html (gerçek yönetim paneli) yalnızca demo şifresiyle açılır.
   herotaksi.com.tr<DOWNLOAD_PATH> → gizli indirme sayfası (yalnızca bağlantıyı bilen açar; arama motorlarına kapalı).
   demo.herotaksi.com.tr   → herkese açık tanıtım sayfası (marketing/demo) ve DEMO yönetim paneli (_demo/admin.html).
                             Demo panel örnek verili ayrı sunucuya (demo-app.herotaksi.com.tr) bağlıdır; şifresiz kapı yok.

   Şifre: GATE_HASH (pbkdf2$iter$salt$hash, Cloudflare Worker Secret; GitHub Actions Secret adı GATE_HASH). Doğru girişte imzalı çerez (30 gün)
   .herotaksi.com.tr alan adına yazılır; app.herotaksi.com.tr de aynı çerezi tanır (bkz. server/worker.js webGate). */

const COOKIE = 'ht_gate';
const TTL = 30 * 86400000;
const PUBLIC_PAGES = ['gizlilik', 'kullanim-kosullari', 'mesafeli-sozlesme', 'iptal-iade'];

const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
function b64url(buf) {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function sameStr(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

export async function verifyGatePassword(pw, stored) {
  const p = String(stored || '').split('$');
  if (p.length !== 4 || p[0] !== 'pbkdf2' || !pw) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(String(pw).slice(0, 200)), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(p[2].match(/../g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: Number(p[1]) }, key, 256);
  return sameStr(hex(bits), p[3]);
}

async function sign(env, exp) {
  const key = await crypto.subtle.importKey('raw', enc.encode('gate:' + env.GATE_HASH), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode('gate|' + exp)));
}

export async function gateOk(request, env) {
  if (!env.GATE_HASH) return false;
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)ht_gate=(\d+)\.([A-Za-z0-9_-]+)/);
  if (!m || Number(m[1]) < Date.now()) return false;
  return sameStr(await sign(env, m[1]), m[2]);
}

function cookieDomain(host) {
  return /(^|\.)herotaksi\.com\.tr$/.test(host) ? '; Domain=herotaksi.com.tr' : '';
}

function safeNext(v) {
  v = String(v || '/');
  return v.startsWith('/') && !v.startsWith('//') ? v.slice(0, 300) : '/';
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function loginPage(next, error) {
  return new Response(`<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>HeroTaksi · Giriş</title>
<link rel="icon" href="/brand/favicon-32.png" sizes="32x32">
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(120% 90% at 70% 0%,#22324a 0%,#0f1722 55%,#0B0F14 100%);color:#fff;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:24px}
.card{width:100%;max-width:380px;background:#121a25;border:1px solid #ffffff14;border-radius:24px;padding:32px 28px;box-shadow:0 30px 80px #0008}
img{height:44px;display:block;margin:0 auto 22px}h1{font-size:20px;margin:0 0 6px;text-align:center}p{margin:0 0 22px;color:#9fb0c4;text-align:center;font-size:14px}
input{width:100%;padding:14px 16px;border-radius:14px;border:1px solid #ffffff22;background:#0B0F14;color:#fff;font-size:16px;outline:none}
input:focus{border-color:#FFD21F}
.password-wrap{position:relative}
.password-wrap input{padding-right:58px}
.password-toggle{position:absolute;right:8px;top:50%;transform:translateY(-50%);width:auto;margin:0;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:#FFD21F;font-size:13px;font-weight:700;cursor:pointer}
.password-toggle:focus-visible{outline:2px solid #FFD21F;outline-offset:2px}
button[type=submit]{width:100%;margin-top:14px;padding:14px;border:0;border-radius:14px;background:#FFD21F;color:#0B0F14;font-weight:800;font-size:16px;cursor:pointer}
.err{background:#ff4d4d1f;color:#ff9a9a;border-radius:12px;padding:10px 12px;margin-bottom:14px;font-size:14px;text-align:center}
</style></head><body>
<form class="card" method="post" action="/_giris">
<img src="/brand/herotaksi-logo.svg" alt="HeroTaksi">
<h1>Yönetici erişimi</h1><p>Bu alan yalnızca yetkili yöneticiler içindir.</p>
${error ? '<div class="err">' + esc(error) + '</div>' : ''}
<input type="hidden" name="next" value="${esc(next)}">
<div class="password-wrap">
<input id="admin-password" type="password" name="password" placeholder="Şifre" autocomplete="current-password" autofocus required>
<button class="password-toggle" type="button" id="toggle-password" aria-controls="admin-password" aria-pressed="false">Göster</button>
</div>
<button type="submit">Giriş yap</button>
</form>
<script>
(function(){
  var field=document.getElementById('admin-password');
  var toggle=document.getElementById('toggle-password');
  if(!field||!toggle)return;
  toggle.addEventListener('click',function(){
    var visible=field.type==='password';
    field.type=visible?'text':'password';
    toggle.textContent=visible?'Gizle':'Göster';
    toggle.setAttribute('aria-pressed',visible?'true':'false');
  });
})();
</script></body></html>`, {
    status: error ? 401 : 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
      'strict-transport-security': 'max-age=31536000'
    }
  });
}

function redirect(to, extra) {
  const h = new Headers({
    location: to, 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'strict-transport-security': 'max-age=31536000'
  });
  if (extra) for (const [k, v] of extra) h.append(k, v);
  return new Response(null, { status: 302, headers: h });
}

// html_handling = "none": dosya yolu birebir. Uzantısız adresler için .html ve /index.html denenir.
async function asset(request, env, pathname, opts) {
  const u = new URL(request.url);
  const tries = pathname.endsWith('/') ? [pathname + 'index.html']
    : /\.[a-z0-9]+$/i.test(pathname) ? [pathname] : [pathname, pathname + '.html', pathname + '/index.html'];
  let res;
  for (const p of tries) {
    u.pathname = p;
    res = await env.ASSETS.fetch(new Request(u.toString(), { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers: request.headers }));
    if (res.status !== 404) break;
  }
  const h = new Headers(res.headers);
  h.set('x-content-type-options', 'nosniff');
  h.set('referrer-policy', 'no-referrer');
  h.set('x-frame-options', 'DENY');
  h.set('strict-transport-security', 'max-age=31536000');
  if (opts && opts.noindex) { h.set('x-robots-tag', 'noindex, nofollow'); h.set('cache-control', 'no-store'); }
  res = new Response(res.body, { status: (opts && opts.status) || res.status, headers: h });
  return res;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    const path = url.pathname;
    const demo = host.startsWith('demo.');

    // Demo alan adi ve tum alt yollar kalici olarak kapali.
    if (host === 'demo.herotaksi.com.tr') {
      return new Response('HeroTaksi demo hizmeti kapatildi.', {
        status: 410,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff' }
      });
    }

    // Demo alan adi kapali; ana alan adindaki gercek yonetici girisi ve oturum cikisi
    // asagidaki guvenli GATE_HASH/cerez akisi uzerinden calismaya devam eder.

    // --- giriş / çıkış (her iki adreste) ---
    if (path === '/_giris') {
      if (request.method === 'POST') {
        let form;
        try { form = await request.formData(); } catch (e) { form = new FormData(); }
        const next = safeNext(form.get('next'));
        const pw = String(form.get('password') || '');
        // Parolalar büyük/küçük harfe duyarlıdır; sessiz normalizasyon parola güvenliğini zayıflatır.
        if (!(await verifyGatePassword(pw, env.GATE_HASH))) {
          await new Promise((r) => setTimeout(r, 700));
          return loginPage(next, 'Şifre hatalı.');
        }
        const exp = String(Date.now() + TTL);
        const cookie = `${COOKIE}=${exp}.${await sign(env, exp)}; Path=/; Max-Age=${TTL / 1000}; HttpOnly; Secure; SameSite=Lax${cookieDomain(host)}`;
        return redirect(next, [['set-cookie', cookie]]);
      }
      return loginPage(safeNext(url.searchParams.get('next')), '');
    }
    if (path === '/_cikis') {
      return redirect('/', [['set-cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax${cookieDomain(host)}`]]);
    }
    if (path.startsWith('/brand/')) return asset(request, env, path);

    // --- demo.herotaksi.com.tr: herkese açık tanıtım sayfası + örnek verili demo paneli (indirme yok) ---
    // Demo panelinin kendi girişi vardır ve ayrı demo veritabanını kullanır; gerçek veriye dokunmaz.
    if (demo) {
      if (path === '/' || path === '/index.html') return asset(request, env, '/_demo/index.html', { noindex: true });
      if (path === '/admin' || path === '/admin.html') {
        if (env.DEMO_BACKEND_ENABLED !== '1') {
          return new Response('Demo yönetim paneli şu anda kapalı. Tanıtım sayfası kullanılabilir.', {
            status: 503,
            headers: {
              'content-type': 'text/plain; charset=utf-8',
              'cache-control': 'no-store',
              'x-content-type-options': 'nosniff',
              'x-robots-tag': 'noindex, nofollow'
            }
          });
        }
        return asset(request, env, '/_demo/admin.html', { noindex: true });
      }
      // panel stili (admin.html → styles.css); yoksa ana sayfaya yönlenip panel stilsiz açılıyordu
      if (path === '/styles.css') return asset(request, env, '/_demo/styles.css');
      if ((path.startsWith('/assets/') || path.startsWith('/akis/')) && !path.includes('..')) return asset(request, env, '/_demo' + path, { noindex: true });
      return redirect('/');
    }

    // --- gizli indirme sayfası (DOWNLOAD_PATH, site.toml): yolcu/sürücü · Android/iPhone ---
    if (env.DOWNLOAD_PATH && (path === env.DOWNLOAD_PATH || path === env.DOWNLOAD_PATH + '/')) {
      return asset(request, env, '/_indir/index.html', { noindex: true });
    }

    // --- lansman: SITE_MODE = "acik" ise ana adreste tam site (admin.html yine demo şifresiyle) ---
    if (env.SITE_MODE === 'acik' && path !== '/admin' && path !== '/admin.html' && !path.startsWith('/_demo/') && !path.startsWith('/_yakinda/') && !path.startsWith('/_indir/')) {
      const res = await asset(request, env, path);
      return res.status === 404 ? redirect('/') : res;
    }

    // --- herotaksi.com.tr: herkese "Yakında" ---
    if (path === '/admin' || path === '/admin.html') {
      if (!(await gateOk(request, env))) return redirect('/_giris?next=' + encodeURIComponent('/admin.html'));
      return asset(request, env, '/admin.html', { noindex: true });
    }
    const page = path.replace(/^\/+|\.html$|\/+$/g, '');
    if (PUBLIC_PAGES.includes(page)) return asset(request, env, '/' + page + '.html');
    if (path.startsWith('/_yakinda/') && !path.endsWith('/')) return asset(request, env, path);
    if (path === '/robots.txt') {
      return new Response('User-agent: *\nAllow: /\nDisallow: /admin.html\nDisallow: /_giris\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    if (path !== '/' && path !== '/index.html') return redirect('/');
    return asset(request, env, '/_yakinda/index.html');
  }
};

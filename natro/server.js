import crypto from 'node:crypto';
// HeroTaksi · Node.js sunucusu (Natro cPanel)
// Cloudflare Worker kodunu (worker.js) değiştirmeden çalıştırır:
//   env.DB     → yerleşik SQLite (node:sqlite) üzerinde D1 uyumlu küçük katman
//   env.ASSETS → public/ klasöründen statik dosya sunumu
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import { Readable, Writable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from './worker.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const DB_PATH = process.env.DB_PATH || path.join(HERE, '..', 'herotaksi-data', 'herotaksi.db');

// ---------- D1 uyumlu veritabanı ----------
function openDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  return db;
}
const clean = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

class Statement {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.db, this.sql, args.map(clean)); }
  firstSync(col) {
    const row = this.db.prepare(this.sql).get(...this.args);
    if (!row) return null;
    const obj = { ...row };
    return col ? (obj[col] ?? null) : obj;
  }
  first(col) {
    try { return Promise.resolve(this.firstSync(col)); }
    catch (e) { return Promise.reject(e); }
  }
  allSync() {
    const rows = this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...r }));
    return { results: rows, success: true, meta: {} };
  }
  all() {
    try { return Promise.resolve(this.allSync()); }
    catch (e) { return Promise.reject(e); }
  }
  runSync() {
    const r = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
  }
  run() {
    try { return Promise.resolve(this.runSync()); }
    catch (e) { return Promise.reject(e); }
  }
}
export function d1(db) {
  return {
    prepare: (sql) => new Statement(db, sql),
    // Cloudflare D1 batch() işlemleri tek transaction içinde yürütür.
    // Natro/SQLite adaptörü de aynı atomiklik garantisini vermelidir; aksi halde
    // bakiye + yolculuk/ödeme kayıtları çok adımlı bir işlemde yarım kalabilir.
    batch: (list) => {
      let started = false;
      try {
        db.exec('BEGIN IMMEDIATE');
        started = true;
        // SQLite işlemleri senkrondur. Await kullanma: aynı bağlantıda ikinci istek
        // transaction açıkken araya girip iç içe BEGIN çalıştırmamalıdır.
        const out = [];
        for (const s of list) out.push(s.runSync());
        db.exec('COMMIT');
        started = false;
        return Promise.resolve(out);
      } catch (e) {
        if (started) {
          try { db.exec('ROLLBACK'); } catch (_) { /* transaction zaten kapanmış olabilir */ }
        }
        return Promise.reject(e);
      }
    },
    exec: async (sql) => { db.exec(sql); return { count: 1 }; }
  };
}

// ---------- statik dosyalar ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8', '.apk': 'application/vnd.android.package-archive', '.woff2': 'font/woff2'
};
function findFile(pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  if (p.indexOf('\u0000') !== -1) return null;                         // boş karakterle yol kesme girişimi
  if (p.indexOf('..') !== -1) p = path.normalize(p);                   // ../ dizin çıkışları normalize edilir
  const base = path.normalize(path.join(PUBLIC, p));
  // Dizin sınırı: PUBLIC'in kendisi ya da PUBLIC + ayırıcı ile başlamalı.
  // (Eski startsWith(PUBLIC) kontrolü "public-yedek" gibi komşu klasörleri de kabul ediyordu.)
  if (base !== PUBLIC && !base.startsWith(PUBLIC + path.sep)) return null;
  const tries = p.endsWith('/') ? [path.join(base, 'index.html')] : [base, base + '.html', path.join(base, 'index.html')];
  for (const f of tries) {
    if (f !== PUBLIC && !f.startsWith(PUBLIC + path.sep)) continue;     // .html/.html/index.html denemeleri de sınır içinde kalmalı
    try { if (fs.statSync(f).isFile()) return f; } catch { /* yok */ }
  }
  return null;
}
export const assets = {
  async fetch(request) {
    const url = new URL(request.url);
    const file = findFile(url.pathname);
    if (!file) {
      const nf = path.join(PUBLIC, '404.html');
      return new Response(fs.existsSync(nf) ? fs.readFileSync(nf) : 'Sayfa bulunamadı', {
        status: 404, headers: { 'content-type': 'text/html; charset=utf-8' }
      });
    }
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'content-type': TYPES[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600'
    };
    if (ext === '.apk') headers['content-disposition'] = 'attachment; filename="' + path.basename(file) + '"';
    return new Response(request.method === 'HEAD' ? null : fs.readFileSync(file), { status: 200, headers });
  }
};

// ---------- Node http ↔ Fetch API köprüsü ----------
export function makeHandler(env) {
  return async (req, res) => {
    try {
      const proto = req.headers['x-forwarded-proto'] || 'https';
      const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
      const url = new URL(req.url, proto + '://' + host);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (v != null) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      }
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim(); // son giriş: önündeki vekil sunucunun gördüğü gerçek adres (ilk girişi istemci uydurabilir)
      if (ip) headers.set('cf-connecting-ip', ip);
      let body;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks = [];
        let size = 0;
        for await (const c of req) { size += c.length; if (size > 2.5e6) throw new Error('İstek çok büyük'); chunks.push(c); }
        body = Buffer.concat(chunks);
      }
      const request = new Request(url, { method: req.method, headers, body });
      const response = await worker.fetch(request, env, { waitUntil() {}, passThroughOnException() {} });
      const out = {};
      response.headers.forEach((v, k) => { out[k] = v; });
      out['x-content-type-options'] = out['x-content-type-options'] || 'nosniff';
      res.writeHead(response.status, out);
      if (response.body && req.method !== 'HEAD') res.end(Buffer.from(await response.arrayBuffer()));
      else res.end();
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Sunucu hatası' }));
    }
  };
}

export function start(port) {
  const E = process.env;
  const env = { DB: d1(openDb(DB_PATH)), ASSETS: assets, ADMIN_PASSWORD: E.ADMIN_PASSWORD, ADMIN_FACTORY_TEST: E.TRIP_TEST === '1' ? E.ADMIN_FACTORY_TEST : undefined, RIDE_IP_LIMIT: E.RIDE_IP_LIMIT, REG_IP_LIMIT: E.REG_IP_LIMIT, APPLY_IP_LIMIT: E.APPLY_IP_LIMIT,
    ADMIN_EMAIL: E.ADMIN_EMAIL, APP_URL: E.APP_URL, RESEND_API_KEY: E.RESEND_API_KEY, MAIL_FROM: E.MAIL_FROM,
    NETGSM_USER: E.NETGSM_USER, NETGSM_PASS: E.NETGSM_PASS, NETGSM_HEADER: E.NETGSM_HEADER,
    SIPAY_APP_ID: E.SIPAY_APP_ID, SIPAY_APP_SECRET: E.SIPAY_APP_SECRET, SIPAY_MERCHANT_KEY: E.SIPAY_MERCHANT_KEY, SIPAY_BASE_URL: E.SIPAY_BASE_URL,
    IYZICO_API_KEY: E.IYZICO_API_KEY, IYZICO_SECRET_KEY: E.IYZICO_SECRET_KEY, IYZICO_BASE_URL: E.IYZICO_BASE_URL, SELFIE_ENCRYPTION_KEY: E.SELFIE_ENCRYPTION_KEY,
    IDENTITY_ENCRYPTION_KEY: E.IDENTITY_ENCRYPTION_KEY };
  // Testlerde iyzico taklidi (yalnızca TRIP_TEST=1 ve IYZICO_TEST=1): ödeme formu açılır ve ödeme başarılı sayılır;
  // sepette 13 ₺ bahşiş ya da 1313 ₺ bakiye yükleme varsa kart reddedilmiş gibi davranır. Gizli anahtar "yanlis" ile başlıyorsa imza hatası verir.
  if (E.TRIP_TEST === '1' && E.IYZICO_TEST === '1') {
    const forms = new Map();
    env.IYZICO_HOOK = async (uri, body, keys) => {
      if (keys && /^yanlis/.test(keys.secret || '')) return { status: 'failure', errorCode: '1001', errorMessage: 'api bilgileri bulunamadı' };
      if (uri === '/payment/iyzipos/installment') return { status: 'success', installmentDetails: [] };
      // kart saklama: kayıtlı karttan 3D'siz çekim; 13 ₺ tutar ya da "red" ile başlayan kart reddedilir
      if (uri === '/payment/auth') {
        const pc = body.paymentCard || {};
        if (!pc.cardUserKey || !pc.cardToken) return { status: 'failure', errorMessage: 'Kart bilgisi eksik' };
        if (Number(body.paidPrice) === 13 || /^red/.test(pc.cardToken)) return { status: 'failure', errorCode: '10051', errorMessage: 'Kart limiti yetersiz' };
        return { status: 'success', paymentStatus: 'SUCCESS', fraudStatus: 1, paymentId: 'PA' + Date.now(), paidPrice: Number(body.paidPrice), basketId: body.basketId };
      }
      if (uri === '/cardstorage/card') return { status: 'success' };
      if (uri.endsWith('/initialize/auth/ecom')) {
        const token = 'tok-' + body.conversationId + '-' + forms.size;
        forms.set(token, body);
        return { status: 'success', token, paymentPageUrl: 'https://sandbox-cpp.iyzipay.com?token=' + token, checkoutFormContent: '' };
      }
      const f = forms.get(body.token);
      if (!f) return { status: 'failure', errorMessage: 'Geçersiz token' };
      if (f.basketItems.some(x => (x.id === 'bahsis' && Number(x.price) === 13) || (x.id === 'bakiye' && Number(x.price) === 1313))) return { status: 'success', paymentStatus: 'FAILURE', errorMessage: 'Kart reddedildi', basketId: f.basketId };
      // e-postasında "kartkaydet" geçen yolcu ödeme formunda "kartımı kaydet"i işaretlemiş sayılır
      const save = /kartkaydet/.test((f.buyer && f.buyer.email) || '');
      return { status: 'success', paymentStatus: 'SUCCESS', fraudStatus: 1, paymentId: 'P' + Date.now(), paidPrice: Number(f.paidPrice), basketId: f.basketId,
        ...(save ? { cardUserKey: 'cuk-' + f.buyer.id, cardToken: 'ctk-' + f.buyer.id, lastFourDigits: '0008', cardAssociation: 'MASTER_CARD' } : {}) };
    };
  }
  // Testlerde Sipay taklidi (yalnızca TRIP_TEST=1 ve SIPAY_TEST=1): ödeme bağlantısı açılır ve ödeme başarılı sayılır;
  // sepette 13 ₺ bahşiş varsa kart reddedilmiş gibi davranır (başarısız ödeme testi için).
  if (E.TRIP_TEST === '1' && E.SIPAY_TEST === '1') {
    const links = new Map();
    env.SIPAY_APP_SECRET = 'test-app-secret'; env.SIPAY_MERCHANT_KEY = 'test-merchant-key';
    // hash_key, Sipay belgesindeki doğrulama koduyla çözülür: üretilen hash'in Sipay'in beklediği biçimde olduğu test edilir
    const unhash = (hk) => {
      try {
        const [iv, salt, msg] = String(hk).replace(/__/g, '/').split(':');
        const pw = crypto.createHash('sha1').update(env.SIPAY_APP_SECRET).digest('hex');
        const key = crypto.createHash('sha256').update(pw + salt).digest('hex').slice(0, 32);
        const d = crypto.createDecipheriv('aes-256-cbc', Buffer.from(key, 'utf8'), Buffer.from(iv, 'utf8'));
        return d.update(msg, 'base64', 'utf8') + d.final('utf8');
      } catch (e) { return ''; }
    };
    env.SIPAY_HOOK = async (uri, body) => {
      if (uri === '/ccpayment/purchase/link') {
        const inv = JSON.parse(body.invoice);
        const order = 'VP' + Date.now() + links.size;
        links.set(inv.invoice_id, { inv, order });
        return { status: true, status_code: 100, success_message: 'Success !', link: 'https://provisioning.sipay.com.tr/ccpayment/makepayment/' + order, order_id: order };
      }
      if (uri === '/ccpayment/api/checkstatus') {
        const l = links.get(body.invoice_id);
        if (unhash(body.hash_key) !== body.invoice_id + '|' + env.SIPAY_MERCHANT_KEY) return { status_code: 68, transaction_status: '', message: 'Invalid hash key', invoice_id: body.invoice_id };
        if (!l || body.merchant_key !== env.SIPAY_MERCHANT_KEY) return { status_code: 32, transaction_status: 'Failed', message: 'Invalid invoice id', invoice_id: body.invoice_id };
        if (l.inv.items.some(x => (x.name === 'Sürücü bahşişi' && Number(x.price) === 13) || (/^Bakiye yükleme/.test(x.name) && Number(x.price) === 1313))) {
          return { status_code: 41, transaction_status: 'Failed', message: 'Kart reddedildi', invoice_id: body.invoice_id, order_id: l.order, transaction_amount: Number(l.inv.total) };
        }
        return { status_code: 100, transaction_status: 'Completed', invoice_id: body.invoice_id, order_id: l.order, transaction_amount: Number(l.inv.total), transaction_type: 'Auth' };
      }
      return { status: false, status_code: 0 };
    };
  }
  // Test: yolculuk ölçümü testleri konum zamanını kendisi verir (canlıda asla açılmaz)
  if (E.TRIP_TEST === '1') env.TRIP_TEST = '1';
  // Test: mesaj çevirisi taklidi (yalnız TRIP_TEST=1 ve TRANSLATE_TEST=1): "[en] nitem" (harfleri ters) döner; "çevrilemez" içeren metin çevrilmez
  if (E.TRIP_TEST === '1' && E.TRANSLATE_TEST === '1') env.TRANSLATE_HOOK = async (text, from, to) => (/çevrilemez/.test(text) ? '' : '[' + to + '] ' + [...text].reverse().join(''));
  // Testlerde SMTP: cloudflare:sockets yerine yerel TCP (TLS'siz) — tests/mail.mjs'nin sahte SMTP sunucusuna bağlanır
  if (E.TRIP_TEST === '1' && E.SMTP_TEST_PORT) {
    const wrap = (sock) => {
      const o = { readable: Readable.toWeb(sock), writable: Writable.toWeb(sock) };
      o.startTls = () => o; o.close = async () => { sock.end(); };
      return o;
    };
    env.SOCKET_CONNECT = () => wrap(net.connect(Number(E.SMTP_TEST_PORT), '127.0.0.1'));
  }
  // Test/deneme: e-postaları ve SMS'leri göndermek yerine dosyaya yaz (MAIL_OUTBOX=/yol/outbox.jsonl)
  if (E.MAIL_OUTBOX) {
    env.MAIL_HOOK = async (m) => fs.appendFileSync(E.MAIL_OUTBOX, JSON.stringify({ type: 'mail', ...m }) + '\n');
    if (E.SMS_TEST === '1') env.SMS_HOOK = async (m) => fs.appendFileSync(E.MAIL_OUTBOX, JSON.stringify({ type: 'sms', ...m }) + '\n');
  }
  // Günlük hakediş zamanlayıcısı (Cloudflare cron karşılığı): 10 dakikada bir bakar, 03:00'te kapanan dilim bir kez kesilir
  if (typeof worker.scheduled === 'function' && E.PAYOUT_CRON !== '0') {
    const tick = () => worker.scheduled({ cron: 'natro' }, env, { waitUntil() {} }).catch(e => console.error('hakediş zamanlayıcısı:', e && e.message));
    setTimeout(tick, 5000).unref();
    setInterval(tick, 10 * 60 * 1000).unref();
  }
  const server = http.createServer(makeHandler(env));
  server.listen(port, () => console.log('HeroTaksi çalışıyor · port ' + port + ' · veritabanı ' + DB_PATH));
  return server;
}

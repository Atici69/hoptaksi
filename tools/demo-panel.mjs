#!/usr/bin/env node
/* Demo yönetim paneli: marketing/public/admin.html'den demo kopyasını üretir.
   - API yalnızca ayrı demo sunucusuna bağlanır.
   - Demo yönetici e-postası gösterilebilir; parola asla istemci HTML'sine yazılmaz.
   - Demo parolası yalnızca DEMO_ADMIN_HASH Actions Secret üzerinden sunucuda doğrulanır.
   Kullanım: node tools/demo-panel.mjs <admin.html> <çıktı> */
import fs from 'node:fs';
const [src, out] = process.argv.slice(2);
if (!src || !out) throw new Error('Kullanım: node tools/demo-panel.mjs <admin.html> <çıktı>');
let h = fs.readFileSync(src, 'utf8');
const rep = (a, b) => { if (!h.includes(a)) throw new Error('Bulunamadı: ' + a.slice(0, 60)); h = h.replace(a, b); };
rep("var API = 'https://app.herotaksi.com.tr';", "var API = 'https://demo-app.herotaksi.com.tr';");
rep('<p>Devam etmek için yönetici şifreni gir.</p>\n    <label for="pw">Şifre</label>',
  '<p>Demo yönetici hesabı: <b>demo@herotaksi.com.tr</b>. Şifre, size iletilen demo erişim şifresidir.</p>\n    <label for="demoEmail">E-posta</label>\n    <input id="demoEmail" type="email" value="demo@herotaksi.com.tr" placeholder="demo@herotaksi.com.tr" autocomplete="username" required>\n    <label for="pw">Şifre</label>');
rep("body: JSON.stringify({password: pw, remember: $('remember').checked})",
  "body: JSON.stringify({email: ($('demoEmail') || {}).value || '', password: pw, remember: $('remember').checked})");
rep('id="forgotLink" style="display:block;', 'id="forgotLink" style="display:none;');
rep('</body>', '<div style="position:fixed;left:12px;bottom:12px;z-index:99999;background:#FFD21F;color:#0B0F14;font:800 12px/1 system-ui,sans-serif;padding:8px 12px;border-radius:999px;box-shadow:0 6px 18px #0006;pointer-events:none">DEMO · örnek veriler</div></body>');
if (h.includes('demo-hero')) throw new Error('Güvenlik hatası: demo parolası HTML çıktısına sızdı.');
fs.writeFileSync(out, h);
console.log('Demo paneli hazır; parola HTML çıktısına eklenmedi: ' + out);

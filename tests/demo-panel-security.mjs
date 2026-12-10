import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herotaksi-demo-panel-'));
try {
  const out = path.join(dir, 'admin.html');
  const r = spawnSync(process.execPath, ['tools/demo-panel.mjs', 'marketing/public/admin.html', out], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout || 'demo panel üretimi başarısız');
  const html = fs.readFileSync(out, 'utf8');
  if (html.includes('demo-hero')) throw new Error('Demo parolası oluşturulan HTML içinde bulundu.');
  if (!html.includes('id="demoEmail"')) throw new Error('Demo e-posta alanı oluşturulmadı.');
  if (!html.includes('https://demo-app.herotaksi.com.tr')) throw new Error('Demo API adresi uygulanmadı.');
  console.log('PASS: demo paneli parolayı istemci HTML çıktısına sızdırmıyor');
  console.log('PASS: demo paneli e-posta alanı ve ayrı demo API kullanıyor');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

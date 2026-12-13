import fs from 'node:fs';
const admin = fs.readFileSync('.github/workflows/yonetim.yml', 'utf8');
const deploy = fs.readFileSync('.github/workflows/cloudflare.yml', 'utf8');
const site = fs.readFileSync('cloudflare/site.toml', 'utf8');
const siteWorker = fs.readFileSync('server/site-worker.js', 'utf8');
const appGate = fs.readFileSync('server/apk-kapisi.js', 'utf8');
function check(name, ok) {
  if (!ok) throw new Error('FAIL: ' + name);
  console.log('PASS: ' + name);
}
const reset = admin.split('      - name: Şifre sıfırla')[1]?.split('      - name: Sürücü ekle')[0] || '';
const add = admin.split('      - name: Sürücü ekle')[1]?.split('      - name: Sistem durumu')[0] || '';
check('Sürücü şifre sıfırlamada e-posta SQL literal olarak kaçırılır', reset.includes('E_SQL=$(printf') && reset.includes("WHERE email = '$E_SQL'"));
check('Sürücü eklemede e-posta SQL literal olarak kaçırılır', add.includes('E_SQL=$(printf') && add.includes("VALUES ('$ID', '$AD', '$E_SQL'"));
check('Canlı dağıtım otomatik tetiklenmez; manuel onay gerektirir', deploy.includes('workflow_dispatch:') && deploy.includes('confirm_live_deploy') && deploy.includes("inputs.confirm_live_deploy == true") && !deploy.includes('workflow_run:'));
check('TCKN anahtarı canlı dağıtım öncesi sabit Actions Secret olarak zorunludur; otomatik üretilmez', deploy.includes('IDENTITY_ENCRYPTION_KEY GitHub Actions Secret zorunlu') && !deploy.includes('IDENTITY_ENCRYPTION_KEY=$(openssl rand -base64 32)'));
check('Demo sunucusu, demo veritabanı ve demo alan adları dağıtımdan tamamen kaldırıldı',
  !fs.existsSync('cloudflare/demo-app.toml') && !fs.existsSync('marketing/demo') && !fs.existsSync('.github/workflows/demo-akis.yml') &&
  !/demo/i.test(deploy) && !/DEMO/.test(site) && !/demo/i.test(siteWorker) && !/DEMO/.test(appGate));
check('Ana alan adı dışındaki herotaksi.com.tr alt alan adları ana siteye yönlenir',
  siteWorker.includes("host.endsWith('.herotaksi.com.tr')") && siteWorker.includes("Response.redirect('https://herotaksi.com.tr/', 301)"));
check('Gerçek admin paneli açık kalır; GATE_HASH kapısı korunur', !siteWorker.includes("if (path === '/_giris' || path === '/_cikis' || path === '/admin' || path === '/admin.html')") && siteWorker.includes("if (path === '/admin' || path === '/admin.html')") && siteWorker.includes('gateOk(request, env)'));
const appConfig = fs.readFileSync('cloudflare/app.toml', 'utf8');
check('Gizli indirme sayfası kaldırıldı (site, dağıtım ve ayarda iz yok)', !fs.existsSync('marketing/indir') && !siteWorker.includes('DOWNLOAD_PATH') && !site.includes('DOWNLOAD_PATH') && !deploy.includes('_indir'));
check('Canlı APK indirme kapısı açık olarak yapılandırılmış', /APK_ACIK = "1"/.test(appConfig));


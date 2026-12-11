import fs from 'node:fs';
const admin = fs.readFileSync('.github/workflows/yonetim.yml', 'utf8');
const demo = fs.readFileSync('.github/workflows/demo-akis.yml', 'utf8');
const deploy = fs.readFileSync('.github/workflows/cloudflare.yml', 'utf8');
const site = fs.readFileSync('cloudflare/site.toml', 'utf8');
const siteWorker = fs.readFileSync('server/site-worker.js', 'utf8');
const demoConfig = fs.readFileSync('cloudflare/demo-app.toml', 'utf8');
const appGate = fs.readFileSync('server/apk-kapisi.js', 'utf8');
function check(name, ok) {
  if (!ok) throw new Error('FAIL: ' + name);
  console.log('PASS: ' + name);
}
const reset = admin.split('      - name: Şifre sıfırla')[1]?.split('      - name: Sürücü ekle')[0] || '';
const add = admin.split('      - name: Sürücü ekle')[1]?.split('      - name: Sistem durumu')[0] || '';
check('Sürücü şifre sıfırlamada e-posta SQL literal olarak kaçırılır', reset.includes('E_SQL=$(printf') && reset.includes("WHERE email = '$E_SQL'"));
check('Sürücü eklemede e-posta SQL literal olarak kaçırılır', add.includes('E_SQL=$(printf') && add.includes("VALUES ('$ID', '$AD', '$E_SQL'"));
const publish = demo.split('      - name: Dala işle')[1] || '';
check('Demo görüntü yakalama başarısızsa main dalına commit/push yapılmaz', /^\n        if: success\(\)/.test(publish));
check('Demo görüntü yakalama job adımı always() koşuluyla yayın yapmaz', !/^\n        if: always\(\)/.test(publish));
check('Canlı dağıtım otomatik tetiklenmez; manuel onay gerektirir', deploy.includes('workflow_dispatch:') && deploy.includes('confirm_live_deploy') && deploy.includes("inputs.confirm_live_deploy == true") && !deploy.includes('workflow_run:'));
check('TCKN anahtarı canlı dağıtım öncesi sabit Actions Secret olarak zorunludur; otomatik üretilmez', deploy.includes('IDENTITY_ENCRYPTION_KEY GitHub Actions Secret zorunlu') && !deploy.includes('IDENTITY_ENCRYPTION_KEY=$(openssl rand -base64 32)'));
check('Demo tanıtım alan adı demo parolalarından bağımsız olarak her dağıtımda bağlanır', deploy.includes('demo.$ZONE') && deploy.includes('Tanitim alt alani demo sunucusundan bagimsizdir'));
check('Demo ana alan adı her dağıtımda 410 Gone ile kapalıdır', deploy.includes('demo.$ZONE') && siteWorker.includes("host === 'demo.herotaksi.com.tr'") && siteWorker.includes('status: 410'));
check('Demo API alan adı yalnızca 410 Gone döndüren kapalı Worker çalıştırır', demoConfig.includes('pattern = "demo-app.herotaksi.com.tr"') && demoConfig.includes('DEMO = "1"') && appGate.includes("env.DEMO || '') === '1'") && appGate.includes('status: 410'));
check('Demo veritabanı, örnek veri ve demo yayını devre dışıdır', deploy.includes('Demo sunucusunu kalici kapat') && !deploy.includes('confirm_demo_deploy') && !deploy.includes('demo-seed.mjs'));
check('Demo API ve tanıtım alanı kapalıdır; ana site demo kimlik bilgilerine bağlı değildir', site.includes('DEMO_BACKEND_ENABLED = "0"') && siteWorker.includes("host === 'demo.herotaksi.com.tr'"));
check('Gerçek admin paneli demo kapatma kuralıyla 410 yapılmaz; GATE_HASH kapısı korunur', !siteWorker.includes("if (path === '/_giris' || path === '/_cikis' || path === '/admin' || path === '/admin.html')") && siteWorker.includes("if (path === '/admin' || path === '/admin.html')") && siteWorker.includes('gateOk(request, env)'));
const downloadPage = fs.readFileSync('marketing/indir/index.html', 'utf8');
const appConfig = fs.readFileSync('cloudflare/app.toml', 'utf8');
check('Yolcu ve sürücü Android indirme düğmeleri gerçek APK uç noktalarına bağlı ve etkin', (downloadPage.match(/href="https:\/\/app\.herotaksi\.com\.tr\/dl\/herotaksi\.apk"/g) || []).length === 1 && (downloadPage.match(/href="https:\/\/app\.herotaksi\.com\.tr\/dl\/herotaksi-surucu\.apk"/g) || []).length === 1 && !/data-os="android"[^>]*aria-disabled="true"/.test(downloadPage));
check('Canlı APK indirme kapısı açık olarak yapılandırılmış', /APK_ACIK = "1"/.test(appConfig));


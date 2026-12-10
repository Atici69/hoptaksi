import fs from 'node:fs';
const admin = fs.readFileSync('.github/workflows/yonetim.yml', 'utf8');
const demo = fs.readFileSync('.github/workflows/demo-akis.yml', 'utf8');
const deploy = fs.readFileSync('.github/workflows/cloudflare.yml', 'utf8');
const site = fs.readFileSync('cloudflare/site.toml', 'utf8');
const siteWorker = fs.readFileSync('server/site-worker.js', 'utf8');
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
check('Demo API özel alan adı yalnızca demo kimlik bilgileri geçerliyken bağlanır', deploy.includes('demo-app.$ZONE') && deploy.includes('if [ "$DEMO_ENABLED" = "1" ]; then'));
check('Demo sunucusu canlı dağıtımdan ayrı ikinci açık onay olmadan yayınlanmaz', deploy.includes('confirm_demo_deploy') && deploy.includes("inputs.confirm_demo_deploy == true") && deploy.includes("env.DEMO_ENABLED == '1' && inputs.confirm_demo_deploy == true"));
check('Demo API kapalıyken tanıtım sayfası açık, yönetim paneli kapalı kalır', site.includes('DEMO_BACKEND_ENABLED = "0"') && siteWorker.includes("env.DEMO_BACKEND_ENABLED !== '1'"));

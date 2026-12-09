import fs from 'node:fs';
const admin = fs.readFileSync('.github/workflows/yonetim.yml', 'utf8');
const demo = fs.readFileSync('.github/workflows/demo-akis.yml', 'utf8');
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

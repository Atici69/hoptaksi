// Sürücü vardiyası ve kimlik doğrulama için statik güvenlik/regresyon kontrolleri.
import { readFileSync } from 'node:fs';
import { check, summary } from './lib.mjs';

const worker=readFileSync(new URL('../server/worker.js',import.meta.url),'utf8');
const driverApp=readFileSync(new URL('../sofor.html',import.meta.url),'utf8');
const admin=readFileSync(new URL('../marketing/public/admin.html',import.meta.url),'utf8');
const android=readFileSync(new URL('../android-sofor/java/com/herotaksi/surucu/Main.java',import.meta.url),'utf8');
const manifest=readFileSync(new URL('../android-sofor/AndroidManifest.xml',import.meta.url),'utf8');
const workflow=readFileSync(new URL('../.github/workflows/cloudflare.yml',import.meta.url),'utf8');
const appToml=readFileSync(new URL('../cloudflare/app.toml',import.meta.url),'utf8');
const natroServer=readFileSync(new URL('../natro/server.js',import.meta.url),'utf8');
const shiftIntegration=readFileSync(new URL('./driver-shifts.mjs',import.meta.url),'utf8');

// Profil fotoğrafı yalnızca yönetici tarafından atanır; sürücü tarafında yükleme akışı yoktur.
console.log('— Sürücü kimlik doğrulama');
check('Selfie ve vardiya tabloları D1 ensure şemasına eklenir',
  worker.includes('CREATE TABLE IF NOT EXISTS driver_shifts') &&
  worker.includes('CREATE TABLE IF NOT EXISTS driver_identity_checks'));
check('Selfie yalnız AES-GCM ile şifrelenerek saklanır',
  worker.includes("name:'AES-GCM'") && worker.includes('crypto.subtle.encrypt') &&
  worker.includes('crypto.subtle.decrypt') && worker.includes('SELFIE_ENCRYPTION_KEY'));
check('Şifreleme anahtarı yoksa selfie yükleme güvenli biçimde reddedilir',
  /catch \(e\) \{ return json\(\{ok:false,error:'Kimlik doğrulama güvenli biçimde yapılandırılmamış/.test(worker));
check('Selfie uç noktası sürücü oturumu ve profil fotoğrafı ister',
  /path === '\/api\/driver\/identity\/selfie'[\s\S]{0,500}checkDriver/.test(worker) &&
  /if \(!d\.photo\)/.test(worker));
check('Selfie yüklemesinde JPEG imzası da doğrulanır',
  worker.includes('selfieBytes[0]!==0xff') && worker.includes('selfieBytes[selfieBytes.length-1]!==0xd9'));
check('Selfie yüklemesinde boyut ve MIME doğrulanır',
  /data\.length > 300000/.test(worker) && /body\.mime !== 'image\/jpeg'/.test(worker));
check('Selfie verisi için yedi günlük saklama temizliği korunur',
  // Bakım turu (Cron), selfie gönderimi ve yönetici listesi eski kayıtları siler
  (worker.match(/DELETE FROM driver_identity_checks WHERE created < \?/g)||[]).length >= 3);
check('Selfie onayı yedi gün geçerlidir ve vardiyalar arasında tüketilmez',
  worker.includes("status IN ('approved','consumed')") && worker.includes('now-7*86400000') &&
  !/UPDATE driver_identity_checks SET status='consumed'/.test(worker) &&
  worker.includes('idx_driver_shifts_one_active_driver') && worker.includes('idx_driver_shifts_one_active_plate'));
check('Vardiya başlangıcı son yedi gün içinde onaylı kimlik doğrulaması gerektirir',
  /path === '\/api\/driver\/shift\/start'[\s\S]{0,900}validIdentity\(env,d,now\)/.test(worker) &&
  /async function validIdentity[\s\S]{0,400}reviewed_at>=\?[\s\S]{0,200}IDENT_VALID_MS/.test(worker) &&
  /IDENT_VALID_MS = 7 \* 86400000, IDENT_RENEW_MS = 12 \* 3600000/.test(worker) &&
  /if\(!ident \|\| !ident\.reviewed_at\)/.test(worker));
check('Aynı plakada eş zamanlı ikinci vardiya engellenir',
  /driver_shifts WHERE status='active'[\s\S]{0,250}plate/.test(worker));
check('Vardiya kapatma açık yolculuk varken reddedilir',
  /path === '\/api\/driver\/shift\/end'[\s\S]{0,350}hasActiveRide/.test(worker));
check('Günlük ve kesintisiz vardiya üst sınırı, 10 saat varsayılanı ve 8 saat uyarısı uygulanır',
  /shift_max_minutes INTEGER DEFAULT 600/.test(worker) &&
  /shift_warn_minutes INTEGER DEFAULT 480/.test(worker) &&
  /continuous >= cfg.maxMinutes \* 60000/.test(worker) &&
  worker.includes('continuous_ms:continuous'));
check('Sürücü ekranında kalan vardiya süresi ve yaklaşan limit uyarısı görünür',
  driverApp.includes('S.shiftRemainingMs') &&
  driverApp.includes('Vardiyan bitmek üzere'));
check('Test ortamındaki sahte kimlik/vardiya durumu yalnız TRIP_TEST=1 ile döner',
  /testShift=!shift && env\.TRIP_TEST==='1'/.test(worker) &&
  /testIdentity=!check && env\.TRIP_TEST==='1'/.test(worker));
check('Vardiya test bypass yalnız TRIP_TEST=1 yerel test ortamında çalışır',
  /if \(env\.TRIP_TEST === '1'\) return \{ ok:true, testBypass:true \}/.test(worker));
check('Sürücü feed, çağrı kabulü ve rezervasyon alma aktif vardiya gerektirir',
  /requireActiveShift\(env, fdrv\.id\)/.test(worker) &&
  /requireActiveShift\(env, drv\.id\)/.test(worker) &&
  /path === '\/api\/driver\/reservation\/claim'[\s\S]{0,200}requireActiveShift/.test(worker));
check('7 günlük selfie silme işlemi 5 dakikalık bakım turunda çalışır',
  worker.indexOf('DELETE FROM driver_identity_checks WHERE created < ?', worker.indexOf('async scheduled(event')) <
  worker.indexOf("event.cron !== '0 0 * * *'", worker.indexOf('async scheduled(event')));
check('Süresi dolan vardiya 5 dakikalık Cron ile kapanır; açık yolculuk kesilmez',
  appToml.includes('"*/5 * * * *"') &&
  worker.includes("event.cron !== '0 0 * * *'") &&
  worker.includes("end_reason='auto_limit'") &&
  worker.includes('hasActiveRide(env, sh.driver_id)'));
check('Açık yolculuk sırasında sürücünün konum göndermesi korunur',
  /const hasRideForLocation = await hasActiveRide/.test(worker) &&
  /if \(!hasRideForLocation\)/.test(worker));
check('Plaka başına üçüncü sürücü başvurusu ve kaydı engellenir',
  (worker.match(/Bu plakada zaten iki sürücü kayıtlı/g)||[]).length >= 3);

console.log('— Yönetim ve sürücü ekranları');
check('Yönetici bekleyen selfie listesini ve şifreli selfie incelemesini kullanabilir',
  worker.includes('/api/admin/driver/identity-checks') &&
  worker.includes("path === '/api/admin/driver/identity-check'") &&
  worker.includes('/api/admin/driver/identity-review'));
check('Yönetici vardiya ayarlarını ve geçmişini görebilir',
  worker.includes('/api/admin/driver-shift-config') && worker.includes('/api/admin/driver-shifts'));
check('Admin panelinde vardiya ve kimlik bölümü bulunur',
  admin.includes('data-sec="vardiya"') && admin.includes('id="sec-vardiya"') &&
  admin.includes('id="identityApprove"') && admin.includes('id="identityReject"'));
check('Selfie ekranı kamera izni beklenirken de vazgeçme düğmesini açık tutar',
  driverApp.includes("document.getElementById('heroSelfieCancel').onclick=closeSelfieCapture") &&
  driverApp.includes('document.body.appendChild(m)') &&
  driverApp.includes('  startSelfieCamera(requestId);'));
check('Selfie kamera akışı iptal sonrası geç gelirse izleri durdurur',
  driverApp.includes('requestId!==SELFIE_REQUEST_ID') &&
  driverApp.includes('stream.getTracks().forEach(function(t){t.stop();})'));
check('Selfie çekimi yalnız kamera görüntüsü hazır olduğunda etkinleşir ve yeniden deneme sunar',
  driverApp.includes('SELFIE_READY') &&
  driverApp.includes('heroSelfieRetry') &&
  driverApp.includes('v.readyState<2'));
check('Sürücü uygulaması gerçek kamera görüntüsü alır ve selfie API yoluna gönderir',
  driverApp.includes('navigator.mediaDevices.getUserMedia') &&
  driverApp.includes('toDataURL') &&
  driverApp.includes("api('/driver/identity/selfie'") &&
  driverApp.includes("api('/driver/shift/start'") &&
  driverApp.includes("api('/driver/shift/end'"));
check('Sürücü profil fotoğrafını yalnız yönetici yönetir; ruhsat dosyaları ayrı Araçlarım akışından yüklenir',
  driverApp.includes('Profil fotoğrafın yönetici tarafından tanımlandı.') &&
  driverApp.includes('Fotoğrafını yönetici eklemelidir.') &&
  !/input[^>]+id=["']pfPhoto["'][^>]*type=["']file/i.test(driverApp) &&
  driverApp.includes('id="vRuhsat"') && driverApp.includes('data-act="vehicle-submit"'));
check('Profil fotoğrafı eksik sürücüye selfie kamerası açılmadan önce yönetici uyarısı verilir',
  // Profil bilgisi gelmemişse önce sunucudan yeniden sorulur, sonra uyarı verilir (fotoğraf varken yanlış uyarıyı önler)
  /if\(r && r\.code==='identity_required'\)\{[\s\S]{0,300}if\(!ME\.photo\)\{try\{await loadMe\(\);\}catch\(e\)\{\}\}\s*if\(!ME\.photo\)\{/.test(driverApp) &&
  driverApp.includes('yönetici profil fotoğrafını hesabına eklemelidir.'));
check('Daha önce rıza vermiş sürücüde selfie ekranında tekrar kutucuk gösterilmez',
  driverApp.includes('SELFIE_FACE.auto&&(SELFIE_FACE.consent||!!(cb&&cb.checked))') &&
  driverApp.includes('var needConsent=SELFIE_FACE.auto&&!SELFIE_FACE.consent;') &&
  driverApp.includes("(needConsent?'<label class=\"hs-consent\">"));
check('Otomatik doğrulamada elle gönderme düğmesi baştan gösterilmez; yalnız rıza verilmezse ya da iki deneme tamamlanamazsa açılır',
  !/hs-box[\s\S]{0,1200}Selfie çek ve gönder/.test(driverApp.slice(driverApp.indexOf('async function beginSelfieCapture'))) &&
  driverApp.includes("SELFIE_FAILS>=2?'<button type=\"button\" class=\"hs-link\" id=\"heroSelfieManual\">") &&
  driverApp.includes('Rıza vermeden selfieyi yönetici onayına gönder'));
check('Selfie, sunucunun verdiği tek kullanımlık oturumla gönderilir ve ilerleme adımları gösterilir',
  driverApp.includes("api('/driver/identity/session'") &&
  driverApp.includes('consent:true,session:session}') &&
  driverApp.includes('onProgress:function(n)') &&
  driverApp.includes('class="hs-steps"'));
check('Eski yüz vektörü 7 gün sonra yeniden doğrulamayı engellemez; tekrar koruması 10 dakikayla sınırlıdır',
  worker.includes('created > ? ORDER BY created DESC LIMIT 20') && worker.includes('Date.now()-10*60000'));
check('Sürücü uygulaması çevrimiçi durumunu sunucu vardiyasına bağlar',
  driverApp.includes("store.get('online', false)") &&
  driverApp.includes("api('/driver/identity/status',{timeout:15000})") &&
  driverApp.includes("if(S.online) endDriverShift();"));
check('Çevrimiçi/çevrimdışı tek dokunuşta: işlem sürerken yeni dokunuş yok sayılır, düğme bekleme durumunu gösterir, istek zaman aşımına düşer',
  driverApp.includes('if(SHIFT_BUSY) return;') && driverApp.includes("shiftBusy('on');") && driverApp.includes("shiftBusy('off');") &&
  driverApp.includes('Bağlanıyor…') && driverApp.includes("api('/driver/shift/start',{method:'POST',body:{},timeout:15000})") &&
  driverApp.includes('ctl.abort()'));
check('Aynı ekran yeniden çizilmez; harita yalnız ekran değişince kurulur (dokunuş kaybı ve açılış tutukluğu)',
  driverApp.includes('sameView = viewEl.__html === v') && driverApp.includes('if(!sameView){ if(el(\'lmap\')) initMap();'));
check('Dinlenme zorunluluğu yalnız dağıtım değişkeni 0 iken pasif; varsayılan olarak etkin kalır',
  /env\.DRIVER_REST_ENFORCED === '0' \? 0 : clampInt\(r && r\.shift_rest_minutes, 0, 1440, 480\)/.test(worker) &&
  appToml.includes('DRIVER_REST_ENFORCED = "0"'));
check('Dinlenme kilidi çevrimiçi düğmesine basılmadan önce kalan süreyle gösterilir',
  worker.includes('rest_remaining_ms:restRemaining') &&
  driverApp.includes("Number(st.rest_remaining_ms||0)>0") &&
  driverApp.includes('restWaitText(st.rest_remaining_ms)'));

console.log('— Android kamera izin güvenliği');
check('Sürücü Android uygulaması kamera iznini tanımlar',
  manifest.includes('android.permission.CAMERA'));
check('WebView kamera iznini yalnız güvenilir Hero Taksi originine verir',
  android.includes('onPermissionRequest(final PermissionRequest request)') &&
  android.includes('trustedOrigin(request.getOrigin().toString())') &&
  android.includes('PermissionRequest.RESOURCE_VIDEO_CAPTURE'));
check('Kamera / mikrofon izni kullanıcı onayı olmadan verilmez',
  android.includes('need.add(android.Manifest.permission.CAMERA)') &&
  android.includes('need.add(android.Manifest.permission.RECORD_AUDIO)') &&
  android.includes('requestPermissions(need.toArray(new String[0]), 2002)') &&
  android.includes('pending.deny()'));
check('WebView yalnız kamera ve mikrofon (sesli arama) kaynaklarını verir, diğerlerini reddeder',
  android.includes('PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) audio = true') &&
  android.includes('else { request.deny(); return; }'));
check('Natro test adaptörü selfie şifreleme anahtarını alır ve test anahtarı geçici üretilir',
  natroServer.includes('SELFIE_ENCRYPTION_KEY: E.SELFIE_ENCRYPTION_KEY') &&
  /SELFIE_ENCRYPTION_KEY=\"\$\(openssl rand -base64 32\)\"/.test(readFileSync(new URL('../.github/workflows/test.yml',import.meta.url),'utf8')));
check('Selfie entegrasyon testi 7 günlük tekrar kullanım ve plaka devrini kapsar',
  shiftIntegration.includes('yönetici kimliği onaylar') &&
  shiftIntegration.includes('aynı 7 günlük selfie onayıyla tekrar vardiya açılır') &&
  shiftIntegration.includes('aynı plakada ikinci sürücü ilk sürücü vardiyası kapanmadan başlayamaz'));
check('Cloudflare dağıtımı selfie şifreleme secretını yalnız Actions Secret üzerinden aktarır',
  workflow.includes('SELFIE_ENCRYPTION_KEY: ${{ secrets.SELFIE_ENCRYPTION_KEY }}') &&
  workflow.includes('GATE_HASH SELFIE_ENCRYPTION_KEY') &&
  workflow.includes('openssl rand -base64 32'));


// Inline browser scripts must parse before a PR can pass.
for (const [name, html] of [['driver',driverApp],['admin',admin]]) {
  let ok=true;
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { new Function(match[1]); } catch (e) { ok=false; console.error(name+' inline script parse error:',e.message); }
  }
  check(name+' HTML inline JavaScript syntax',ok);
}

process.exit(summary()?1:0);

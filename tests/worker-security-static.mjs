// Cloudflare Worker yönetici kimlik doğrulaması için statik regresyon kontrolleri.
import { readFileSync } from 'node:fs';
import { check, summary } from './lib.mjs';

const worker = readFileSync(new URL('../server/worker.js', import.meta.url), 'utf8');
const heroTrustClient = readFileSync(new URL('../server/hero-trust-client.mjs', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../marketing/public/admin.html', import.meta.url), 'utf8');
const passengerApp = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const passengerMain = readFileSync(new URL('../android/java/com/herotaksi/yolcu/Main.java', import.meta.url), 'utf8');
const driverMain = readFileSync(new URL('../android-sofor/java/com/herotaksi/surucu/Main.java', import.meta.url), 'utf8');
const passengerWatcher = readFileSync(new URL('../android/java/com/herotaksi/yolcu/RideWatcherService.java', import.meta.url), 'utf8');
const passengerPrefs = readFileSync(new URL('../android/java/com/herotaksi/yolcu/SecurePrefs.java', import.meta.url), 'utf8');
const iosBridge = readFileSync(new URL('../ios/Shared/NativeBridge.swift', import.meta.url), 'utf8');
const siteWorker = readFileSync(new URL('../server/site-worker.js', import.meta.url), 'utf8');
const driverApp = readFileSync(new URL('../sofor.html', import.meta.url), 'utf8');
const deployWorkflow = readFileSync(new URL('../.github/workflows/cloudflare.yml', import.meta.url), 'utf8');
const natroBuild = readFileSync(new URL('../natro/build.sh', import.meta.url), 'utf8');

console.log('— Site giriş kapısı');
check('Kapı parolası büyük/küçük harfe duyarlıdır ve otomatik normalize edilmez',
  /const pw = String\(form\.get\('password'\) \|\| ''\)/.test(siteWorker) &&
  /verifyGatePassword\(pw, env\.GATE_HASH\)/.test(siteWorker) &&
  !/pw\.toLowerCase\(\)|\.trim\(\)/.test(siteWorker));
check('Kaynak kodda eski demo parolası bulunmaz',
  !siteWorker.includes('demo-hero') && !worker.includes('demo-hero'));
check('Kapı çerezi HttpOnly, Secure ve SameSite=Lax olarak ayarlanır',
  /HttpOnly; Secure; SameSite=Lax/.test(siteWorker));
check('Uygulama/API yanıtları güvenlik başlıklarını içerir',
  worker.includes("'x-content-type-options': 'nosniff'") &&
  worker.includes("'referrer-policy': 'strict-origin-when-cross-origin'") &&
  worker.includes("'x-frame-options': 'DENY'") &&
  worker.includes("'strict-transport-security': 'max-age=31536000'"));
check('Site yanıtları temel güvenlik başlıklarını içerir',
  siteWorker.includes("h.set('x-content-type-options', 'nosniff')") &&
  siteWorker.includes("h.set('referrer-policy', 'no-referrer')") &&
  siteWorker.includes("h.set('x-frame-options', 'DENY')") &&
  siteWorker.includes("h.set('strict-transport-security', 'max-age=31536000')"));
check('Gerçek yönetici paneli ikinci GATE_HASH kapısı olmadan kendi giriş ekranını açar',
  /if \(path === '\/admin' \|\| path === '\/admin\.html'\) \{[\s\S]{0,260}return asset\(request, env, '\/admin\.html', \{ noindex: true \}\);/.test(siteWorker) &&
  !/if \(path === '\/admin' \|\| path === '\/admin\.html'\) \{[\s\S]{0,220}gateOk\(request, env\)/.test(siteWorker));
check('Yönetici giriş ekranında mevcut e-posta tabanlı şifremi unuttum akışı bulunur',
  admin.includes('forgotLink') && admin.includes("'/api/auth/forgot'") &&
  /kind:\s*'a'/.test(admin));
check('Yeni sürücü için kriptografik rastgele ilk şifre üretimi ve göster/gizle kontrolü bulunur',
  admin.includes('id="generateDriverPassword"') &&
  admin.includes('window.crypto.getRandomValues(values)') &&
  admin.includes('id="showDriverPassword"') &&
  admin.includes("this.checked ? 'text' : 'password'") &&
  admin.includes('mevcut şifre daha sonra görüntülenemez'));
check('Yeni sürücünün ilk giriş bilgileri oluşturma başarılı olduktan sonra tek seferlik gösterilir ve gizlenince temizlenir',
  admin.includes('id="driverCreatedCredentials"') &&
  admin.includes("$('createdDriverEmail').textContent = createdEmail") &&
  admin.includes("$('createdDriverPassword').textContent = createdPassword") &&
  admin.includes("$('createdDriverPassword').textContent = '';") &&
  admin.includes("$('driverCreatedCredentials').classList.add('hidden')"));

check('Tek seferlik sürücü ilk giriş bilgileri zaman aşımında ve sayfadan ayrılırken otomatik temizlenir',
  admin.includes('createdDriverCredentialsTimer = setTimeout(clearCreatedDriverCredentials, 120000)') &&
  admin.includes('window.addEventListener(\'pagehide\', clearCreatedDriverCredentials)') &&
  admin.includes('function clearCreatedDriverCredentials()'));
check('Yönetici giriş ekranında parola göster/gizle seçeneği bulunur',
  admin.includes('id="showLoginPassword"') &&
  admin.includes("$('pw').type = this.checked ? 'text' : 'password';"));
const approvalStart = worker.indexOf('const approval = [');
const approvalEnd = worker.indexOf('const committed = await env.DB.batch(approval)', approvalStart);
const approvalBlock = worker.slice(approvalStart, approvalEnd);
check('Sürücü başvurusu onayı hesap, araç, belgeler ve başvuru durumunu tek D1 batch işleminde yazar',
  approvalStart >= 0 && approvalEnd > approvalStart &&
  approvalBlock.includes("UPDATE applications SET status = 'onaylandi'") &&
  approvalBlock.includes('INSERT INTO drivers') &&
  approvalBlock.includes('INSERT INTO vehicles') &&
  approvalBlock.includes('INSERT INTO documents') &&
  approvalBlock.includes('status NOT IN (\'taslak\', \'onaylandi\')') &&
  worker.includes('if (!committed[0]?.meta?.changes || !committed[1]?.meta?.changes)'));
check('Yönetici şifre yenileme sunucu tarafında tek kullanımlık süreli tokenla yapılır',
  worker.includes("path === '/api/auth/forgot'") && worker.includes("path === '/api/auth/reset'") &&
  worker.includes("kind === 'a'") && worker.includes('RESET_MIN * 60000') &&
  worker.includes("UPDATE resets SET used = 1 WHERE id = ? AND used = 0"));
check('Demo sitesi, eski yönetici paneli ve demo giriş URLleri 410 Gone döndürür',
  siteWorker.includes("host === 'demo.herotaksi.com.tr'") &&
  siteWorker.includes("path === '/_giris'") &&
  siteWorker.includes("path === '/admin.html'") &&
  siteWorker.includes('status: 410'));

check('Production CORS allowlist eski preview alan adlarını içermez',
  !worker.includes('freebuff.site') && !worker.includes('atici69.github.io'));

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
check('Üretimde sabit/fabrika yönetici parolası kabul edilmez',
  !worker.includes('DEFAULT_ADMIN_HASH') &&
  /async function factoryHash\(env\)[\s\S]{0,180}return env\.ADMIN_FACTORY_TEST \? sha256hex\([\s\S]{0,100}: ''/.test(worker));
check('Yönetim paneli kurulum tokenını başlıkta gönderir',
  /headers:\s*\{[^}]*'x-admin-token': SETUP_TOKEN/.test(admin) &&
  !/JSON\.stringify\(\{token:\s*SETUP_TOKEN/.test(admin));
check('Yönetim paneli şifre değiştirme tokenını başlıkta gönderir',
  /'x-admin-token': TOKS\.get\(\) \|\| ''/.test(admin) &&
  !/JSON\.stringify\(\{token:\s*TOKS\.get\(\)/.test(admin));

check('Geçersiz GPS doğruluğu reddedilir',
  /if \(!Number\.isFinite\(acc\) \|\| acc < 0\) return json\(\{ ok: false, error: 'konum doğruluğu geçersiz' \}, 400\)/.test(worker));
check('GPS doğruluğu 80 metreyi aşarsa koordinat yazılmaz',
  /if \(acc > 80\) return json\(\{ ok: true, ignored: true, reason: 'accuracy' \}\)/.test(worker));
check('Sürücü uygulaması konum izni ve GPS hatalarını sessizce yutmaz',
  /watchPosition\(onFix, geoError, opt\)/.test(driverApp) &&
  /getCurrentPosition\(onFix, geoError, opt\)/.test(driverApp) &&
  /function geoError\(err\)/.test(driverApp));
check('Sürücü uygulaması GPS reddini bildirir ve geçici konum gönderim hatasını yeniden dener',
  /r\.ignored && r\.reason === 'accuracy'/.test(driverApp) &&
  /throw new Error\(\(r && r\.error\)/.test(driverApp) &&
  /locRetryTimer = setTimeout\(/.test(driverApp) &&
  /locRetryDelay = Math\.min\(locRetryDelay \* 2, 30000\)/.test(driverApp) &&
  /locNotice\('Konum sunucuya gönderilemedi/.test(driverApp));
check('Cloudflare dağıtımı mevcut D1 yönetici parolası varsa bootstrap sırrını zorunlu tutmaz',
  /SELECT hash FROM admin WHERE id = 1/.test(deployWorkflow) &&
  /D1 içinde yönetici parolası yok/.test(deployWorkflow) &&
  !/if \(\[ -z "\$ADMIN_PASSWORD" \] \|\| \[ "\$\{#ADMIN_PASSWORD\}" -lt 16 \]\)/.test(deployWorkflow));
check('Mevcut D1 yönetici kaydı varken zayıf eski bootstrap sırrı Worker üzerine yazılmaz',
  /D1 yönetici özeti mevcut; zayıf\/eskimiş bootstrap parolası Worker'a aktarılmadı/.test(deployWorkflow));


check('Yolculuk durum ucu oturumsuz veri döndürmez',
  /const pax = await checkPassenger\(env, passengerTokenOf\(request, \{\}\)\)/.test(worker) &&
  /const drv = await checkDriver\(env, driverTokenOf\(request, \{\}\)\)/.test(worker) &&
  /if \(!isPassengerOwner && !isDriverOwner\)/.test(worker));
check('Yolcu yalnızca kendi yolculuğunu görüntüleyebilir',
  /pax && row\.passenger_id && pax\.id === row\.passenger_id/.test(worker));
check('Sürücü yalnızca kendisine atanmış yolculuğu görüntüleyebilir',
  /drv && row\.driver_id && drv\.id === row\.driver_id/.test(worker));

console.log('\n— Yolculuk ve sürücü fotoğrafı erişim kontrolü');
check('Sürücü fotoğrafı URLsi yalnızca imzalı ve süreli üretilir',
  /row\._photo_url = '\/api\/ride\/photo\?id='/.test(worker) &&
  /signDrv\(env, 'ride-photo\|' \+ row\.id \+ '\|' \+ row\.passenger_id \+ '\|' \+ exp\)/.test(worker));
check('Sürücü fotoğrafı uç noktası imza doğrulaması yapar',
  /const expected = await signDrv\(env, 'ride-photo\|' \+ id \+ '\|' \+ row\.passenger_id \+ '\|' \+ exp\)/.test(worker) &&
  /if \(!sig \|\| sig !== expected\)/.test(worker));
check('Sürücü fotoğrafı bağlantısı en fazla iki dakika geçerlidir',
  /exp > Date\.now\(\) \+ 2 \* 60 \* 1000 \+ 5000/.test(worker));
check('Sürücü fotoğrafı yanıtı önbelleğe alınmaz',
  /'cache-control': 'private, no-store'/.test(worker));

check('Mevcut push-token uç noktası yalnız iOS paketlerini ve APNs token biçimini kaydeder',
  /const expectedBundle = role === 'driver' \? 'com\.herotaksi\.surucu' : 'com\.herotaksi\.yolcu'/.test(worker) &&
  /if \(bundle !== expectedBundle\)/.test(worker) &&
  /if \(!\/\^\[a-f0-9\]\{64,200\}\$\/i\.test\(rawToken\)\)/.test(worker) &&
  /VALUES \(\?, \?, \?, \?, 'ios', \?, \?, \?\)/.test(worker) &&
  !/platform\s*=\s*'android'/.test(worker));

check('iyzico ve Sipay yolculuk tahsilatı kampanya/borç kapanışıyla tek transaction içindedir',
  /async function finalizeRideCardPayment[\s\S]{0,2600}env\.DB\.batch\(statements\)/.test(worker) &&
  /finalizeRideCardPayment\(env, row, 'iyzico'/.test(worker) &&
  /finalizeRideCardPayment\(env, row, 'sipay'/.test(worker) &&
  /changes\(\) > 0/.test(worker));
check('iyzico istemcide bilinmeyen IP için örnek IP uydurmaz',
  /const buyerIp = !ipAddr \|\| ipAddr === 'x' \? undefined/.test(worker) &&
  !worker.includes("ip: !ipAddr || ipAddr === 'x' ? '85.34.78.112' : ipAddr"));
check('iyzico sahte GSM yerine yolcunun doğrulanabilir telefonunu ister',
  !worker.includes('+905000000000') &&
  /if \(!iyzPhone\(u\)\) return \{ error: 'iyzico ile kart ödemesi/.test(worker) &&
  /if \(!iyzPhone\(pax\)\) return \{ ok: false/.test(worker) &&
  /if \(!iyzPhone\(pax\)\) return json\(\{ ok: false/.test(worker) &&
  /pc\.provider === 'iyzico' && !iyzPhone\(u\)/.test(worker));

check('Canlı iyzico gerçek ve kontrol basamakları geçerli TCKN olmadan başlatılmaz',
  /function validTckn\(value\)/.test(worker) &&
  /function iyzBuyer\(env, pax, ipAddr, addr\)/.test(worker) &&
  /if \(!validTckn\(suppliedIdentity\) && !testHook\)/.test(worker) &&
  (worker.match(/iyzBuyer\(env, await withIdentity\(env, (?:u|pax)\), ipAddr, (?:''|addr)\)/g) || []).length >= 4 &&
  /code: 'need_identity'/.test(worker));
check('Sahte TCKN yalnızca test kancasında kullanılabilir; üretim isteğine yazılmaz',
  /testHook \? '11111111111' : undefined/.test(worker));
check('E-posta hata günlükleri sağlayıcı yanıt gövdesi veya kişisel konu bilgisini yazmaz',
  !/await r\.text\(\)\)\.slice\(0, 200\)/.test(worker) &&
  !/E-posta gönderilemedi \(SMTP\): ' \+ \(e && e\.message\)/.test(worker));

check('iyzico ödemesi yalnızca fraudStatus=1 ve SUCCESS ile onaylanır',
  (worker.match(/String\((?:dd|d)\.fraudStatus\) === '1'/g) || []).length >= 3 &&
  !/String\((?:dd|d)\.fraudStatus\) !== '-1'/.test(worker));
check('Kayıtlı kart tahsilatında eksik paymentStatus kabul edilmez',
  !/!d\.paymentStatus \|\| d\.paymentStatus === 'SUCCESS'/.test(worker));
const walletBatchStart = worker.indexOf('const statements = [', worker.indexOf("if (payment === 'bakiye')"));
const walletBatchEnd = worker.indexOf('const batchRes = await env.DB.batch(statements)', walletBatchStart);
const walletBatch = worker.slice(walletBatchStart, walletBatchEnd);
check('Cüzdan düşümü ve yolculuk ödemesi aynı D1 batch işlemindedir',
  walletBatchStart >= 0 && walletBatchEnd > walletBatchStart &&
  walletBatch.includes('UPDATE passengers') && walletBatch.includes('UPDATE rides') &&
  walletBatch.includes('changes() > 0'));
check('İptal borçlarının toplu tahsil kaydı transaction kullanır',
  /const results = await env\.DB\.batch\(stmts\)/.test(worker));

check('Bakiye yüklemesi, bakiye hareketi ve kampanya hakkı tek transaction içinde yazılır',
  /async function finishTopup[\s\S]{0,3200}env\.DB\.batch\(statements\)/.test(worker) &&
  /INSERT INTO wallet_tx/.test(worker) && /INSERT INTO pax_perks/.test(worker));
check('Kartla borç ödemesi ve borç kalemleri tek transaction içinde kapanır',
  /async function finishDebtPayment[\s\S]{0,2200}env\.DB\.batch\(statements\)/.test(worker) &&
  /UPDATE pax_charges SET status = 'odendi'/.test(worker));

check('Yolcu hesabına bağlı olmayan eski çağrılarda başlatma/ödeme/iptal yetkisizdir',
  /async function rideOwnerGate[\s\S]{0,900}Bu eski yolculuk bir yolcu hesabına bağlı değil; işlem yapılamaz/.test(worker) &&
  !/if \(!row \|\| !row\.passenger_id\) return null/.test(worker));
check('Kayıtlı iyzico kartı sağlayıcıdan onay almadan yerelden silinmez',
  /async function deleteSavedCardAtProvider[\s\S]{0,1200}\/cardstorage\/card[\s\S]{0,500}result\.status === 'success'/.test(worker) &&
  /async function erasePassenger[\s\S]{0,500}deleteSavedCardAtProvider\(env, card\)/.test(worker) &&
  /const removed = await deleteSavedCardAtProvider\(env, u\)/.test(worker));
check('Hesap silmede yolcu ve sürücü mesajları/çevirileri temizlenir',
  worker.includes("DELETE FROM ride_msg_tr WHERE msg_id IN (SELECT id FROM ride_msgs WHERE ride_id IN (SELECT id FROM rides WHERE passenger_id = ?))") &&
  worker.includes("DELETE FROM ride_msgs WHERE ride_id IN (SELECT id FROM rides WHERE passenger_id = ?)") &&
  worker.includes("DELETE FROM ride_msg_tr WHERE msg_id IN (SELECT id FROM ride_msgs WHERE ride_id IN (SELECT id FROM rides WHERE driver_id = ?))") &&
  worker.includes("DELETE FROM ride_msgs WHERE ride_id IN (SELECT id FROM rides WHERE driver_id = ?)") &&
  worker.includes("DELETE FROM notifications WHERE uid = ?") &&
  worker.includes("DELETE FROM resets WHERE uid = ? AND kind = 'd'") &&
  worker.includes("DELETE FROM resets WHERE uid = ? AND kind != 'd'"));

console.log('\n— Mobil yolcu oturumu ve arka plan erişimi');
check('Android yolcu oturum anahtarı Android Keystore AES-GCM ile korunur',
  passengerPrefs.includes('AndroidKeyStore') && passengerPrefs.includes('AES/GCM/NoPadding'));
check('Android yolcu köprüsü tokenı güvenli depoya yazar ve temizler',
  /public void setToken\(String value\)[\s\S]{0,220}SecurePrefs\.putString/.test(passengerMain) &&
  /public void clearToken\(\)[\s\S]{0,180}SecurePrefs\.removeString/.test(passengerMain));
check('Android arka plan yolculuk sorgusu x-passenger-token gönderir',
  passengerWatcher.includes('SecurePrefs.getString(this, PREFS, "ptoken")') &&
  passengerWatcher.includes('setRequestProperty("x-passenger-token", token)'));
check('Yolcu web oturumu native arka plan servisine aktarılır',
  passengerApp.includes('function syncNativePassengerToken') &&
  passengerApp.includes('HopNative.setToken(token)') &&
  passengerApp.includes('syncNativePassengerToken();'));
check('iOS arka plan sorgusu yolcu ve sürücü tokenlarını ayrı başlıkta gönderir',
  iosBridge.includes('role == .driver ? "x-driver-token" : "x-passenger-token"'));

check('Android yerel köprüleri ödeme sağlayıcılarında kapalıdır',
  /private void syncBridges\(String url\)[\s\S]{0,220}trustedOrigin\(url\)/.test(passengerMain) &&
  /private void syncBridges\(String url\)[\s\S]{0,220}trustedOrigin\(url\)/.test(driverMain) &&
  !/private void syncBridges\(String url\)[\s\S]{0,220}inAppUrl\(Uri\.parse\(url\)\)/.test(passengerMain) &&
  !/private void syncBridges\(String url\)[\s\S]{0,220}inAppUrl\(Uri\.parse\(url\)\)/.test(driverMain));
check('Android native bridge yalnızca tam app.herotaksi.com.tr origininde açılır',
  passengerMain.includes('"app.herotaksi.com.tr".equalsIgnoreCase(u.getHost())') &&
  driverMain.includes('"app.herotaksi.com.tr".equalsIgnoreCase(u.getHost())'));
check('iOS native bridge yalnızca tam app.herotaksi.com.tr originini kabul eder',
  iosBridge.includes('trustedHosts = ["app.herotaksi.com.tr"]') &&
  iosBridge.includes('return trustedHosts.contains { h == $0 }'));

check('iOS yerel köprüsü yalnız HTTPS ana çerçeveden çağrılabilir',
  iosBridge.includes('let callerScheme = message.frameInfo.request.url?.scheme?.lowercased() ?? ""') &&
  iosBridge.includes('guard callerScheme == "https", NativeBridge.isTrustedHost(callerHost) else { return }'));

const walletPayStart = worker.indexOf("if (payment === 'bakiye')");
const walletPayEnd = worker.indexOf("// ---- kart ----", walletPayStart);
const walletPayBlock = worker.slice(walletPayStart, walletPayEnd);
check('Cüzdan ödeme yanıtı gerçek düşülen cashW/bonusW tutarlarını döndürür',
  walletPayBlock.includes('used: { cash: cashW, bonus: bonusW }') && !walletPayBlock.includes('deb.cash'));

check('Android/iOS yolcu arka plan izleyicisi 401/403/404 durumunda durur',
  passengerWatcher.includes('code == 403 || code == 404') &&
  iosBridge.includes('code == 401 || code == 403 || code == 404'));

check('Android yolcu ve sürücü WebView yerel dosya erişimini kapatır',
  passengerMain.includes('s.setAllowFileAccess(false)') &&
  passengerMain.includes('s.setAllowFileAccessFromFileURLs(false)') &&
  passengerMain.includes('s.setAllowUniversalAccessFromFileURLs(false)') &&
  driverMain.includes('s.setAllowFileAccess(false)') &&
  driverMain.includes('s.setAllowFileAccessFromFileURLs(false)') &&
  driverMain.includes('s.setAllowUniversalAccessFromFileURLs(false)'));

check('Natro app paketi Worker tarafından kullanılan HERO TRUST modülünü de taşır',
  natroBuild.includes('cp "$ROOT/server/hero-trust-client.mjs" "$OUT/app/hero-trust-client.mjs"'));

console.log('— HERO TRUST server-side challenge bridge');
check('HERO TRUST challenge uç noktası yalnızca doğrulanmış sürücü oturumu ister ve hız sınırı uygular',
  worker.includes("/api/driver/identity/hero-trust/challenge") &&
  worker.includes("checkDriver(env, driverTokenOf(request, body))") &&
  worker.includes("hero-trust-challenge:"));
check('HERO TRUST köprüsü feature flag olmadan kapalıdır ve mevcut manuel inceleme korunur',
  heroTrustClient.includes("HERO_TRUST_ENABLED") &&
  worker.includes("mevcut yönetici incelemesi kullanılabilir") &&
  worker.includes("/api/driver/identity/selfie") &&
  worker.includes("/api/admin/driver/identity-review"));
check('HERO TRUST tenant anahtarı yalnız Worker sunucu modülünde kullanılır; Android istemcilerine eklenmez',
  worker.includes("requestHeroTrustDriverChallenge") &&
  !driverMain.includes("HERO_TRUST_API_KEY") &&
  !passengerMain.includes("HERO_TRUST_API_KEY") &&
  !driverApp.includes("HERO_TRUST_API_KEY") &&
  !passengerApp.includes("HERO_TRUST_API_KEY"));

console.log('— Yolcu KVKK bilgilendirmesi');
check('Yolcu kaydında aydınlatma bilgisi ve kullanım koşulları ayrı alınır',
  passengerApp.includes('KVKK Aydınlatma Metnini okudum ve bilgi edindim') &&
  passengerApp.includes('Kullanım Koşullarını') &&
  passengerApp.includes('data-act="kvkk-open"') &&
  passengerApp.includes('heroLoadKvkkNotice') &&
  passengerApp.includes('kvkkAtEnd'));
check('KVKK metni sona kadar kaydırılmadan okundu bildirimi verilemez',
  passengerApp.includes('box.scrollTop + box.clientHeight >= box.scrollHeight - 24') &&
  passengerApp.includes('if(!S.kvkkAtEnd)'));
check('Yolcu aydınlatma sürümü ve tarihleri hesap kaydına yazılır',
  worker.includes('kvkk_notice_version TEXT DEFAULT') &&
  worker.includes('kvkk_notice_at INTEGER') &&
  worker.includes('terms_accepted_at INTEGER') &&
  worker.includes("'2026-12-09-v1', now, now, now, now"));
check('Aydınlatma metni okundu bilgisi açık rıza veya pazarlama izni yerine kullanılmaz',
  passengerApp.includes('bilgi edindim') &&
  !passengerApp.includes('Kampanya ve tanıtım mesajlarını kabul ediyorum'));

console.log('— T.C. kimlik numarası (TCKN)');
check('TCKN şifreli ve maskeli saklanır; düz metin kolonu yok',
  worker.includes("identity_enc TEXT DEFAULT ''") &&
  worker.includes("identity_iv TEXT DEFAULT ''") &&
  worker.includes("identity_mask TEXT DEFAULT ''") &&
  !/identity_number\s+TEXT/.test(worker));
check('TCKN ayrı anahtarla şifrelenir; selfie anahtarı kullanılmaz',
  /async function identityKeyOrNull\(env\)[\s\S]{0,300}IDENTITY_ENCRYPTION_KEY/.test(worker) &&
  /async function encryptIdentity\(env, value\)[\s\S]{0,300}identityKeyOrNull/.test(worker) &&
  !/async function decryptIdentity\(env, enc, iv\)[\s\S]{0,300}selfieKey/.test(worker));
check('İstemciye tam TCKN veya şifreli kayıt dönmez',
  /identity: u\.identity_mask \|\| ''/.test(worker) &&
  /identity_enc, identity_iv, \.\.\.pub/.test(worker) &&
  !/return \{[^}]*identity_enc/.test(worker));
check('Profil uç noktası TCKN biçimini doğrular; boş gönderim kaydı siler',
  worker.includes('if (digits.length !== 11 || !validTckn(digits))') &&
  worker.includes("identity_enc = '', identity_iv = '', identity_mask = ''") &&
  worker.includes('identity_saved_at = NULL'));
check('Hesap silme TCKN kaydını temizler',
  /async function erasePassenger[\s\S]{0,1400}identity_enc = ''/.test(worker));
check('Kart ödemesinde TCKN yoksa istemci Hesap ekranına yönlendirilir',
  passengerApp.includes('id="meTckn"') &&
  passengerApp.includes('data-act="delid"') &&
  passengerApp.includes("r.code==='need_identity'"));

process.exit(summary() ? 1 : 0);

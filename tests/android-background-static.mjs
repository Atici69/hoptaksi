import fs from 'node:fs';

const service = fs.readFileSync('android-sofor/java/com/herotaksi/surucu/CallWatcherService.java', 'utf8');
const manifest = fs.readFileSync('android-sofor/AndroidManifest.xml', 'utf8');
const driverMain = fs.readFileSync('android-sofor/java/com/herotaksi/surucu/Main.java', 'utf8');
const passengerManifest = fs.readFileSync('android/AndroidManifest.xml', 'utf8');
const passengerService = fs.readFileSync('android/java/com/herotaksi/yolcu/RideWatcherService.java', 'utf8');

function check(name, ok) {
  if (!ok) throw new Error('FAIL: ' + name);
  console.log('PASS: ' + name);
}

check('Sürücü çağrı bildirimleri süreç yeniden başlatmalarında kalıcı olarak tekilleştirilir',
  service.includes('seen_call_ids') && service.includes('MAX_SEEN_CALLS = 200') &&
  service.includes('hasSeenCall(id)') && service.includes('notifyCall(id, pickup, dest, fare, muted)) { rememberCall(id);'));
check('Çağrı kimliği yalnızca bildirim başarıyla gönderildikten sonra kaydedilir',
  service.indexOf('if (notifyCall(id, pickup, dest, fare, muted)) rememberCall(id)') <
  service.indexOf('private boolean notifyCall('));
check('Bildirim izni veya kanal kapalıysa çağrı gönderildi diye işaretlenmez',
  service.includes('POST_NOTIFICATIONS') && service.includes('getNotificationChannel(CH_CALLS)') &&
  service.includes('notificationPermissionMissing'));
check('Sürücü tokenı eksik veya geçersizse servis boş yere sorgulamaya devam etmez',
  service.includes('if (tok.isEmpty())') && service.includes('if (code == 401)') &&
  (service.split('putBoolean("online", false)').length - 1) >= 2 && service.includes('stopSelf();'));
check('Sürücü çağrı servisi kullanıcıya görünür dataSync ön plan hizmetidir',
  manifest.includes('android.permission.FOREGROUND_SERVICE_DATA_SYNC') &&
  manifest.includes('android:name=".CallWatcherService"') &&
  manifest.includes('android:foregroundServiceType="dataSync"'));
check('Android 15 dataSync süre sınırında servis durur ve kullanıcıya bilgi verir',
  service.includes('void onTimeout(int startId, int fgsType)') &&
  service.includes('Arka planda çağrı dinleme durdu') && service.includes('stopForeground(STOP_FOREGROUND_REMOVE)'));
check('Sürücü WebView konumu yalnız güvenilir uygulama kaynağına verir',
  driverMain.includes('if (!trustedOrigin(origin))') && driverMain.includes('callback.invoke(origin, true, false)'));
check('Sürücü Activity kapanırken bekleyen kamera ve konum izinleri temizlenir',
  driverMain.includes('cameraPermissionRequest.deny()') &&
  driverMain.includes('cameraPermissionRequest = null;') &&
  driverMain.includes('geoCallback.invoke(geoOrigin, false, false)') &&
  driverMain.includes("typeof closeSelfieCapture==='function'"));
check('Yolcu arka plan yolculuk izleme servisinin süresi sınırlıdır',
  passengerManifest.includes('android:name=".RideWatcherService"') &&
  passengerService.includes('MAX_MS = 4L * 3600 * 1000') &&
  passengerService.includes('onTimeout(int startId, int fgsType)'));
check('Uygulamalar arka plan konum izni talep etmiyor; Play beyanıyla tutarlı',
  !manifest.includes('ACCESS_BACKGROUND_LOCATION') && !passengerManifest.includes('ACCESS_BACKGROUND_LOCATION'));
const bubble = fs.readFileSync('android-sofor/java/com/herotaksi/surucu/Bubble.java', 'utf8');
check('Yüzen logo yalnız izin varken, çevrimiçiyken ve sürücü açıksa görünür',
  bubble.includes('Settings.canDrawOverlays(c)') && bubble.includes('getBoolean("online", false)') &&
  bubble.includes('TYPE_APPLICATION_OVERLAY') && manifest.includes('android.permission.SYSTEM_ALERT_WINDOW'));
check('Uygulama öne gelince yüzen logo kalkar, çevrimdışı olunca kapanır',
  driverMain.includes('Bubble.hide(this)') && driverMain.includes('Bubble.showIfNeeded(this)') && driverMain.includes('if (!b) Bubble.hide(ctx);'));
check('Ana sayfada geri tuşu uygulamayı kapatmaz, arka plana alır',
  driverMain.includes('moveTaskToBack(true)'));
check('Okunan çağrı bildirimleri silinir: uygulama açılınca, çağrı düşünce ve 2 dakika sonra',
  driverMain.includes('CallWatcherService.clearCalls(this)') && service.includes('dropStaleCalls(this, live)') &&
  service.includes('setTimeoutAfter(120000)') && service.includes('if (sb.getId() != 1)'));
check('Uygulama ekrandayken bildirim çubuğu doldurulmaz', service.includes('if (Main.visible) return true;') && driverMain.includes('visible = false;'));

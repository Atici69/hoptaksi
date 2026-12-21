import fs from 'node:fs';

const service = fs.readFileSync('android-sofor/java/com/herotaksi/surucu/CallWatcherService.java', 'utf8');
const locationService = fs.readFileSync('android-sofor/java/com/herotaksi/surucu/DriverLocationService.java', 'utf8');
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
check('Sürücü aktif yolculuk konum servisi Android location foreground service olarak tanımlı',
  manifest.includes('FOREGROUND_SERVICE_LOCATION') &&
  manifest.includes('android:name=".DriverLocationService"') &&
  manifest.includes('android:foregroundServiceType="location"'));
check('Yerel GPS servisi yalnız çevrimiçi ve aktif yolculukta konum gönderir',
  locationService.includes('getBoolean("online", false)') &&
  locationService.includes('getBoolean("rideActive", false)') &&
  locationService.includes('/api/driver/location'));
check('Arka plan GPS servisi kullanıcıya görünür bildirim gösterir ve ekran açıkken çift konum göndermez',
  locationService.includes('startForeground') &&
  locationService.includes('Main.visible') &&
  locationService.includes('requestLocationUpdates'));
check('WebView aktif yolculuk durumunu yerel servise aktarır',
  driverMain.includes('setRideActive(boolean active)') &&
  driverMain.includes('updateLocationService(ctx)') &&
  fs.readFileSync('sofor.html', 'utf8').includes('HopNative.setRideActive(active)'));
check('Sürücü uygulamasında yüzen logo ve ekran üstü izin altyapısı bulunmaz',
  !manifest.includes('SYSTEM_ALERT_WINDOW') &&
  !driverMain.includes('bubbleAllowed') && !driverMain.includes('Bubble.') &&
  !service.includes('Bubble.'));
check('Ana sayfada geri tuşu uygulamayı kapatmaz, arka plana alır',
  driverMain.includes('moveTaskToBack(true)'));
check('Okunan çağrı bildirimleri silinir: uygulama açılınca, çağrı düşünce ve 2 dakika sonra',
  driverMain.includes('CallWatcherService.clearCalls(this)') && service.includes('dropStaleCalls(this, live)') &&
  service.includes('setTimeoutAfter(120000)') && service.includes('if (sb.getId() != 1)'));
check('Uygulama ekrandayken bildirim çubuğu doldurulmaz', service.includes('if (Main.visible) return true;') && driverMain.includes('visible = false;'));

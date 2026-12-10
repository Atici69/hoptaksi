import fs from 'node:fs';

const bridge = fs.readFileSync('ios/Shared/NativeBridge.swift', 'utf8');
const driverInfo = fs.readFileSync('ios/Sofor/Info.plist', 'utf8');
const passengerInfo = fs.readFileSync('ios/Yolcu/Info.plist', 'utf8');

function check(name, ok) {
  if (!ok) throw new Error('FAIL: ' + name);
  console.log('PASS: ' + name);
}

check('iOS sürücü çağrı tekilleştirmesi uygulama yeniden açıldığında korunur',
  bridge.includes('seen_driver_calls') && bridge.includes('ids.suffix(200)') &&
  bridge.includes('private var seenRides: Set<String>'));
check('iOS çağrı bildirimi gönderim sonucu gelmeden kalıcı olarak tüketilmez',
  bridge.includes('pendingRides.contains(id)') && bridge.includes('if success {') &&
  bridge.includes('self.rememberRide(id)') && bridge.includes('self.pendingRides.remove(id)'));
check('iOS çağrı bildirimi kullanıcı izni yoksa başarı sayılmaz',
  bridge.includes('getNotificationSettings') && bridge.includes('settings.authorizationStatus == .authorized') &&
  bridge.includes('completion?(false)'));
check('iOS arka plan başlangıcında çağrı geçmişi sıfırlanmaz',
  !bridge.includes('seenRides.removeAll()'));
check('iOS geçersiz sürücü oturumunda çevrimiçi durumu ve arka plan takibi kapatılır',
  bridge.includes('if code == 401 {') && bridge.includes('self.token = ""') &&
  bridge.includes('self.online = false') && bridge.includes('self.bgTimer?.invalidate()'));
const slash = String.fromCharCode(92);
const hasDoubleEscapedInterpolation = bridge.split("\n").some(line => line.includes(slash + slash + "("));
check('iOS Swift arka plan çağrı URL ve ücret metninde interpolasyon doğru çalışır',
  !hasDoubleEscapedInterpolation &&
  bridge.includes("driver/feed?x=" + slash + "(Int(Date().timeIntervalSince1970 * 1000))") &&
  bridge.includes('fare > 0 ? " · ' + slash + '(fare) ₺" : ""'));
check('iOS sürücü arka plan konumu görünür location modu ve açıklama ile tanımlıdır',
  driverInfo.includes('<string>location</string>') &&
  driverInfo.includes('NSLocationAlwaysAndWhenInUseUsageDescription') &&
  bridge.includes('loc.allowsBackgroundLocationUpdates = true') &&
  bridge.includes('loc.showsBackgroundLocationIndicator = true'));
check('iOS yolcu arka plan izleme süresiz çalışma iddiasında bulunmaz',
  bridge.includes('beginBackgroundTask') && bridge.includes('endPassengerWatch()') &&
  passengerInfo.includes('NSLocationWhenInUseUsageDescription') &&
  !passengerInfo.includes('UIBackgroundModes'));

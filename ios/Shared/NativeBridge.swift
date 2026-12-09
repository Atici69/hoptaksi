import AudioToolbox
import AVFoundation
import CoreLocation
import Foundation
import UIKit
import UserNotifications
import WebKit
import Security

extension Notification.Name {
    static let heroAPNSTokenDidChange = Notification.Name("HeroTaksiAPNSTokenDidChange")
}

/// Receives APNs device tokens for both independent app targets.
final class PushAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let value = deviceToken.map { String(format: "%02x", $0) }.joined()
        UserDefaults.standard.set(value, forKey: "apnsDeviceToken")
        NotificationCenter.default.post(name: .heroAPNSTokenDidChange, object: nil, userInfo: ["token": value])
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NSLog("HeroTaksi APNs registration failed: %@", error.localizedDescription)
    }
}

enum AppRole {
    case passenger
    case driver
}

/// iPhone karşılığı: Android uygulamasındaki window.HopNative, window.HeroLoc ve window.HopTaksi köprüleri.
/// Ayrıca navigator.geolocation uygulamanın kendi konum izniyle çalışır (WebKit'in her açılışta sorduğu site izni çıkmaz).
///
/// Sürücü uygulaması çevrimiçiyken arka plana alınırsa konumu ve gelen çağrıları uygulama kendisi izler:
/// konumu sunucuya gönderir, yeni çağrıda bildirim + ses verir (Android'deki CallWatcherService gibi).
final class NativeBridge: NSObject, WKScriptMessageHandler, CLLocationManagerDelegate, UNUserNotificationCenterDelegate {
    static let base = URL(string: "https://app.herotaksi.com.tr")!

    /// Yerel köprüyü yalnızca bu alan adları (ve nokta sınırlı alt alan adları) kullanabilir.
    /// "evilherotaksi.com.tr" gibi benzer adlar eşleşmez.
    static let trustedHosts = ["app.herotaksi.com.tr"]
    static func isTrustedHost(_ raw: String) -> Bool {
        let h = raw.lowercased()
        if h.isEmpty { return false }
        return trustedHosts.contains { h == $0 }
    }

    let role: AppRole
    weak var webView: WKWebView?
    var onPageReady: (() -> Void)?

    private let loc = CLLocationManager()
    private let store = UserDefaults.standard
    private var webWatching = false
    private var pendingOnce = false
    private var lastLocation: CLLocation?
    private var player: AVAudioPlayer?
    private var bgTimer: Timer?
    private var lastLocationPost = Date.distantPast
    private var seenRides = Set<String>()
    private var rideStatus = ""
    private var bgTask: UIBackgroundTaskIdentifier = .invalid
    private var inBackground = false
    private var didRequestDriverAlwaysLocation = false

    init(role: AppRole) {
        self.role = role
        super.init()
        loc.delegate = self
        loc.desiredAccuracy = kCLLocationAccuracyBest
        loc.distanceFilter = 5
        UNUserNotificationCenter.current().delegate = self
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(didEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(willEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(apnsTokenUpdated(_:)), name: .heroAPNSTokenDidChange, object: nil)
        nc.addObserver(self, selector: #selector(liveActivityTokenUpdated(_:)), name: .heroLiveActivityTokenDidChange, object: nil)
        syncPushToken()
    }

    // MARK: - Kayıtlı ayarlar

    static var deviceLang: String {
        let p = (Locale.preferredLanguages.first ?? "tr").lowercased()
        if p.hasPrefix("tr") { return "tr" }
        if p.hasPrefix("ar") { return "ar" }
        return "en"
    }
    var lang: String {
        get { store.string(forKey: "lang") ?? NativeBridge.deviceLang }
        set { store.set(newValue, forKey: "lang") }
    }
    private var online: Bool {
        get { store.bool(forKey: "online") }
        set { store.set(newValue, forKey: "online") }
    }
    private var muted: Bool {
        get { store.bool(forKey: "muted") }
        set { store.set(newValue, forKey: "muted") }
    }
    private var bgListen: Bool {
        get { store.object(forKey: "bgListen") == nil ? true : store.bool(forKey: "bgListen") }
        set { store.set(newValue, forKey: "bgListen") }
    }
    private var token: String {
        get {
            if let saved = readKeychainToken() { return saved }
            // One-time migration from the previous UserDefaults location.
            let legacy = store.string(forKey: "token") ?? ""
            guard !legacy.isEmpty else { return "" }
            guard writeKeychainToken(legacy) else {
                store.removeObject(forKey: "token")
                return ""
            }
            store.removeObject(forKey: "token")
            return legacy
        }
        set {
            if newValue.isEmpty {
                deleteKeychainToken()
            } else if !writeKeychainToken(newValue) {
                // Fail closed: never retain the session token in UserDefaults.
                deleteKeychainToken()
            }
            store.removeObject(forKey: "token")
        }
    }

    private var keychainAccount: String {
        role == .driver ? "driver-session-token" : "passenger-session-token"
    }

    private func keychainQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.herotaksi.session",
            kSecAttrAccount as String: keychainAccount
        ]
    }

    private func readKeychainToken() -> String? {
        var query = keychainQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func writeKeychainToken(_ value: String) -> Bool {
        let query = keychainQuery()
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData as String] = Data(value.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    private func deleteKeychainToken() {
        SecItemDelete(keychainQuery() as CFDictionary)
    }
    private var rideId: String {
        get { store.string(forKey: "rideId") ?? "" }
        set { store.set(newValue, forKey: "rideId") }
    }

    /// Yerel metin: uygulamanın seçili diline göre
    func t(_ tr: String, _ en: String, _ ar: String) -> String {
        switch lang {
        case "en": return en
        case "ar": return ar
        default: return tr
        }
    }

    // MARK: - Sayfaya eklenen köprü

    var userScript: WKUserScript {
        WKUserScript(source: shim(), injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    private func shim() -> String {
        let state = "{online:\(online),muted:\(muted),bg:\(bgListen),loc:'\(locStatus())',ios:true}"
        return """
        (function(){
          if (window.__heroNative) return;
          var post = function(fn, args){ try { window.webkit.messageHandlers.hero.postMessage({fn: fn, args: args || []}); } catch (e) {} };
          var N = window.__heroNative = \(state);
          window.HopNative = {
            setLang: function(l){ post('setLang', [String(l || '')]); },
            setOnline: function(b){ N.online = !!b; post('setOnline', [!!b]); },
            isOnline: function(){ return N.online; },
            setMuted: function(b){ N.muted = !!b; post('setMuted', [!!b]); },
            isMuted: function(){ return N.muted; },
            setBgListen: function(b){ N.bg = !!b; post('setBgListen', [!!b]); },
            isBgListen: function(){ return N.bg; },
            ring: function(){ post('ring'); },
            stopRing: function(){ post('stopRing'); },
            setToken: function(v){ post('setToken', [String(v || '')]); },
            clearToken: function(){ N.online = false; post('clearToken'); },
            setPlate: function(v){ post('setPlate', [String(v || '')]); },
            openBatterySettings: function(){ post('openAppSettings'); },
            watchRide: function(id){ post('watchRide', [String(id || '')]); },
            stopRide: function(){ post('stopRide'); },
            setRideStatus: function(status, title, detail){ post('setRideStatus', [String(status || ''), String(title || ''), String(detail || '')]); }
          };
          window.HopTaksi = { mapReady: function(){ post('pageReady'); } };
          window.HeroLoc = {
            status: function(){ return N.loc; },
            request: function(){ post('locRequest'); },
            openAppSettings: function(){ post('openAppSettings'); },
            openLocationSettings: function(){ post('openAppSettings'); }
          };
          var W = {}, seq = 0, pend = [], last = null;
          function pos(p){ return { coords: { latitude: p.lat, longitude: p.lon, accuracy: p.acc, altitude: null, altitudeAccuracy: null,
            heading: p.hd >= 0 ? p.hd : null, speed: p.sp >= 0 ? p.sp : null }, timestamp: p.ts }; }
          function err(code, msg){ return { code: code, message: msg, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }; }
          window.__heroGeo = function(p){
            last = p; var o = pos(p), q = pend; pend = [];
            q.forEach(function(c){ try { c.s(o); } catch (e) {} });
            for (var k in W) { try { W[k].s(o); } catch (e) {} }
          };
          window.__heroGeoErr = function(code, msg){
            var e = err(code, msg), q = pend; pend = [];
            q.forEach(function(c){ if (c.e) try { c.e(e); } catch (x) {} });
            for (var k in W) { if (W[k].e) try { W[k].e(e); } catch (x) {} }
          };
          var geo = {
            getCurrentPosition: function(s, e, o){
              o = o || {};
              if (last && Date.now() - last.ts <= (o.maximumAge || 0)) { setTimeout(function(){ s(pos(last)); }, 0); return; }
              var c = { s: s, e: e }; pend.push(c); post('geoOnce');
              if (o.timeout && o.timeout < 600000) setTimeout(function(){
                var i = pend.indexOf(c); if (i > -1) { pend.splice(i, 1); if (e) e(err(3, 'timeout')); }
              }, o.timeout);
            },
            watchPosition: function(s, e){
              var id = ++seq; W[id] = { s: s, e: e }; post('geoWatch', [true]);
              if (last) setTimeout(function(){ if (W[id]) s(pos(last)); }, 0);
              return id;
            },
            clearWatch: function(id){ delete W[id]; if (!Object.keys(W).length) post('geoWatch', [false]); }
          };
          try { Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true }); } catch (e) {}
          window.addEventListener('load', function(){ setTimeout(function(){ post('pageReady'); }, 400); });
        })();
        """
    }

    private func js(_ code: String) {
        DispatchQueue.main.async { [weak self] in self?.webView?.evaluateJavaScript(code, completionHandler: nil) }
    }

    // MARK: - Sayfadan gelen çağrılar

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        // Köprü yalnız ana çerçeveden ve yalnız Hero Taksi sayfalarından çağrılabilir.
        // (Eski sürümde mesajı gönderen sayfanın adresi doğrulanmıyordu.)
        guard message.frameInfo.isMainFrame else { return }
        let originHost = message.frameInfo.securityOrigin.host
        let callerHost = originHost.isEmpty ? (webView?.url?.host ?? "") : originHost
        let callerScheme = message.frameInfo.request.url?.scheme?.lowercased() ?? ""
        guard callerScheme == "https", NativeBridge.isTrustedHost(callerHost) else { return }

        guard let body = message.body as? [String: Any], let fn = body["fn"] as? String else { return }
        let args = body["args"] as? [Any] ?? []
        let s = args.first as? String ?? ""
        let b = args.first as? Bool ?? false
        switch fn {
        case "setLang": if ["tr", "en", "ar"].contains(s) { lang = s }
        case "setOnline":
            online = b
            if b {
                askNotifications()
                ensureDriverBackgroundAuthorization()
            }
        case "setMuted": muted = b
        case "setBgListen": bgListen = b
        case "ring": ring()
        case "stopRing": stopRing()
        case "setToken": token = s; syncPushToken()
        case "clearToken":
            request("/api/device/push-token", method: "POST", body: ["token": "", "bundle_id": pushBundleID]) { _, _ in }
            token = ""; online = false
        case "setPlate": store.set(s, forKey: "plate")
        case "openAppSettings":
            if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
        case "watchRide":
            rideId = s; rideStatus = ""
            updateRideActivity(title: t("Sürücü aranıyor", "Finding a driver", "جارٍ البحث عن سائق"),
                               detail: t("Yolculuk hazırlanıyor", "Your ride is being prepared", "يجري تجهيز رحلتك"),
                               status: "matching")
            askNotifications()
            bgTimer?.invalidate()
            bgTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in self?.pollRide() }
            pollRide()
        case "stopRide":
            if !rideId.isEmpty {
                updateRideActivity(title: t("Yolculuk kapatıldı", "Ride closed", "تم إغلاق الرحلة"),
                                   detail: "", status: "done", end: true)
            }
            rideId = ""; rideStatus = ""; bgTimer?.invalidate(); bgTimer = nil
        case "setRideStatus":
            let status = s
            let title = args.count > 1 ? (args[1] as? String ?? "") : ""
            let detail = args.count > 2 ? (args[2] as? String ?? "") : ""
            updateRideActivity(title: title.isEmpty ? activityTitle(for: status) : title,
                               detail: detail, status: status,
                               end: ["done", "cancelled", "expired"].contains(status))
        case "pageReady": onPageReady?()
        case "locRequest": requestLocation()
        case "geoOnce": geoOnce()
        case "geoWatch": geoWatch(b)
        default: break
        }
    }

    // MARK: - Konum

    private var authStatus: CLAuthorizationStatus { loc.authorizationStatus }
    private var authorized: Bool { authStatus == .authorizedWhenInUse || authStatus == .authorizedAlways }

    /// Android ile aynı değerler: granted | denied (sorulabilir) | blocked (ayarlardan açılmalı) | gps-off
    func locStatus() -> String {
        if !CLLocationManager.locationServicesEnabled() { return "gps-off" }
        switch authStatus {
        case .notDetermined: return "denied"
        case .denied, .restricted: return "blocked"
        default: return "granted"
        }
    }

    /// Sürücü çevrimiçi olmayı açıkça seçtiğinde, arka plan konumu için iOS'un Always iznini ister.
    /// Önce When-In-Use alınır; ardından iOS'un ikinci izin akışı başlatılır.
    private func ensureDriverBackgroundAuthorization() {
        guard role == .driver, online else { return }
        switch authStatus {
        case .notDetermined:
            loc.requestWhenInUseAuthorization()
        case .authorizedWhenInUse:
            guard !didRequestDriverAlwaysLocation else { return }
            didRequestDriverAlwaysLocation = true
            loc.requestAlwaysAuthorization()
        default:
            break
        }
    }

    private func requestLocation() {
        if authStatus == .notDetermined { loc.requestWhenInUseAuthorization() }
        else if !authorized, let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
    }

    private func geoOnce() {
        if authStatus == .notDetermined { pendingOnce = true; loc.requestWhenInUseAuthorization(); return }
        if !authorized { js("window.__heroGeoErr && window.__heroGeoErr(1, 'denied')"); return }
        if let l = lastLocation, Date().timeIntervalSince(l.timestamp) < 10 { send(l); return }
        pendingOnce = true
        if webWatching { loc.startUpdatingLocation() } else { loc.requestLocation() }
    }

    private func geoWatch(_ on: Bool) {
        webWatching = on
        if on {
            if authStatus == .notDetermined { loc.requestWhenInUseAuthorization() }
            else if authorized { loc.startUpdatingLocation() }
            else { js("window.__heroGeoErr && window.__heroGeoErr(1, 'denied')") }
        } else if !driverBackgroundActive {
            loc.stopUpdatingLocation()
        }
    }

    private func send(_ l: CLLocation) {
        let ms = Int(l.timestamp.timeIntervalSince1970 * 1000)
        js("window.__heroGeo && window.__heroGeo({lat:\(l.coordinate.latitude),lon:\(l.coordinate.longitude),acc:\(max(0, l.horizontalAccuracy)),hd:\(l.course),sp:\(l.speed),ts:\(ms)})")
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        js("if(window.__heroNative){window.__heroNative.loc='\(locStatus())';} window.dispatchEvent(new Event('herolocperm'));")
        if authorized {
            if role == .driver && online && authStatus == .authorizedWhenInUse {
                ensureDriverBackgroundAuthorization()
            }
            if webWatching { loc.startUpdatingLocation() }
            if pendingOnce { loc.requestLocation() }
        } else if authStatus != .notDetermined, pendingOnce || webWatching {
            pendingOnce = false
            js("window.__heroGeoErr && window.__heroGeoErr(1, 'denied')")
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last else { return }
        lastLocation = l
        pendingOnce = false
        if !inBackground { send(l) }
        if driverBackgroundActive { postDriverLocation(l) }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard pendingOnce else { return }
        pendingOnce = false
        let denied = (error as? CLError)?.code == .denied
        js("window.__heroGeoErr && window.__heroGeoErr(\(denied ? 1 : 2), 'location')")
    }

    // MARK: - Çağrı sesi

    func ring() {
        if muted { return }
        AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
        if player?.isPlaying == true { return }
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, options: [.duckOthers])
            try AVAudioSession.sharedInstance().setActive(true)
            let p = try AVAudioPlayer(data: NativeBridge.ringTone())
            p.numberOfLoops = 2
            p.volume = 1
            p.play()
            player = p
        } catch {}
    }

    func stopRing() {
        player?.stop()
        player = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }

    /// Kısa, iki tonlu zil (WAV, uygulama içinde üretilir)
    static func ringTone() -> Data {
        let rate = 22050
        var samples = [Int16]()
        let pattern: [(Double, Double)] = [(880, 0.18), (0, 0.06), (1175, 0.18), (0, 0.06), (880, 0.18), (0, 0.06), (1175, 0.22), (0, 0.5)]
        for (freq, dur) in pattern {
            let n = Int(Double(rate) * dur)
            for i in 0..<n {
                let env = min(1.0, Double(i) / 200.0, Double(n - i) / 200.0)
                let v = freq == 0 ? 0 : sin(2 * Double.pi * freq * Double(i) / Double(rate)) * 0.8 * env
                samples.append(Int16(v * Double(Int16.max)))
            }
        }
        var d = Data()
        func u32(_ v: UInt32) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 4)) }
        func u16(_ v: UInt16) { var x = v.littleEndian; d.append(Data(bytes: &x, count: 2)) }
        let bytes = UInt32(samples.count * 2)
        d.append("RIFF".data(using: .ascii)!); u32(36 + bytes); d.append("WAVE".data(using: .ascii)!)
        d.append("fmt ".data(using: .ascii)!); u32(16); u16(1); u16(1); u32(UInt32(rate)); u32(UInt32(rate * 2)); u16(2); u16(16)
        d.append("data".data(using: .ascii)!); u32(bytes)
        samples.withUnsafeBufferPointer { d.append(Data(buffer: $0)) }
        return d
    }

    // MARK: - Bildirimler

    private var pushBundleID: String {
        role == .driver ? "com.herotaksi.surucu" : "com.herotaksi.yolcu"
    }

    @objc private func apnsTokenUpdated(_ notification: Notification) {
        if let value = notification.userInfo?["token"] as? String, !value.isEmpty {
            store.set(value, forKey: "apnsDeviceToken")
            syncPushToken()
        }
    }

    @objc private func liveActivityTokenUpdated(_ notification: Notification) {
        guard let value = notification.userInfo?["token"] as? String,
              let ride = notification.userInfo?["rideID"] as? String,
              let activityRole = notification.userInfo?["role"] as? String,
              activityRole == (role == .driver ? "driver" : "passenger"),
              !ride.isEmpty, !token.isEmpty else { return }
        request("/api/device/live-activity-token", method: "POST",
                body: ["token": value, "ride_id": ride, "bundle_id": pushBundleID, "lang": lang]) { _, _ in }
    }

    private func removeLiveActivityToken(for ride: String) {
        guard !ride.isEmpty, !token.isEmpty else { return }
        request("/api/device/live-activity-token", method: "POST",
                body: ["token": "", "ride_id": ride, "bundle_id": pushBundleID]) { _, _ in }
    }

    private func syncPushToken() {
        guard !token.isEmpty, let deviceToken = store.string(forKey: "apnsDeviceToken"),
              deviceToken.range(of: "^[a-fA-F0-9]{64,200}$", options: .regularExpression) != nil else { return }
        request("/api/device/push-token", method: "POST",
                body: ["token": deviceToken, "bundle_id": pushBundleID, "lang": lang]) { _, _ in }
    }

    private func askNotifications() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in
            DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    private func notify(id: String, title: String, body: String) {
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        c.sound = .default
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: c, trigger: nil), withCompletionHandler: nil)
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([])   // uygulama açıkken sayfa zaten gösterir
    }

    // MARK: - Arka plan

    private var driverBackgroundActive: Bool {
        role == .driver && inBackground && online && bgListen && !token.isEmpty && authStatus == .authorizedAlways
    }

    @objc private func didEnterBackground() {
        inBackground = true
        if role == .driver {
            guard driverBackgroundActive else { loc.stopUpdatingLocation(); return }
            loc.allowsBackgroundLocationUpdates = true
            loc.showsBackgroundLocationIndicator = true
            loc.pausesLocationUpdatesAutomatically = false
            loc.startUpdatingLocation()
            seenRides.removeAll()
            bgTimer?.invalidate()
            bgTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
                self?.pollDriverFeed()
                if let self = self, !self.rideId.isEmpty { self.pollRide() }
            }
        } else {
            loc.stopUpdatingLocation()
            guard !rideId.isEmpty else { return }
            // Yolcu: iOS arka planda kısa bir süre çalışmaya izin verir; bu sürede yolculuk durumu izlenir.
            bgTask = UIApplication.shared.beginBackgroundTask { [weak self] in self?.endPassengerWatch() }
            bgTimer?.invalidate()
            bgTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in self?.pollRide() }
        }
    }

    @objc private func willEnterForeground() {
        inBackground = false
        bgTimer?.invalidate(); bgTimer = nil
        if role == .driver {
            loc.allowsBackgroundLocationUpdates = false
            loc.showsBackgroundLocationIndicator = false
        }
        endPassengerWatch()
        if !rideId.isEmpty {
            bgTimer?.invalidate()
            bgTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in self?.pollRide() }
            pollRide()
        }
        if webWatching && authorized { loc.startUpdatingLocation() }
        js("if(window.__heroNative){window.__heroNative.loc='\(locStatus())';} window.dispatchEvent(new Event('herolocperm'));")
    }

    private func endPassengerWatch() {
        if role == .passenger { bgTimer?.invalidate(); bgTimer = nil }
        if bgTask != .invalid { UIApplication.shared.endBackgroundTask(bgTask); bgTask = .invalid }
    }

    private func request(_ path: String, method: String = "GET", body: [String: Any]? = nil,
                         done: @escaping (Int, [String: Any]?) -> Void) {
        guard let url = URL(string: path, relativeTo: NativeBridge.base) else { return }
        var r = URLRequest(url: url, timeoutInterval: 8)
        r.httpMethod = method
        r.setValue("application/json", forHTTPHeaderField: "content-type")
        r.setValue(role == .driver ? "HeroTaksiSurucu-iOS/1.1 (bg)" : "HeroTaksi-iOS/1.1 (bg)", forHTTPHeaderField: "User-Agent")
        if !token.isEmpty {
            r.setValue(token, forHTTPHeaderField: role == .driver ? "x-driver-token" : "x-passenger-token")
        }
        if let body = body { r.httpBody = try? JSONSerialization.data(withJSONObject: body) }
        URLSession.shared.dataTask(with: r) { data, resp, _ in
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            DispatchQueue.main.async { done(code, json) }
        }.resume()
    }

    private func postDriverLocation(_ l: CLLocation) {
        guard Date().timeIntervalSince(lastLocationPost) > 8, l.horizontalAccuracy >= 0 else { return }
        lastLocationPost = Date()
        request("/api/driver/location", method: "POST",
                body: ["lat": l.coordinate.latitude, "lon": l.coordinate.longitude, "acc": l.horizontalAccuracy]) { _, _ in }
    }

    private func pollDriverFeed() {
        guard driverBackgroundActive else { bgTimer?.invalidate(); bgTimer = nil; return }
        request("/api/driver/feed?x=\(Int(Date().timeIntervalSince1970 * 1000))") { [weak self] code, json in
            guard let self = self else { return }
            if code == 401 { self.token = ""; return }
            guard code == 200, let rides = json?["rides"] as? [[String: Any]] else { return }
            for rd in rides {
                guard let id = rd["id"] as? String, !id.isEmpty, !self.seenRides.contains(id) else { continue }
                self.seenRides.insert(id)
                let pickup = rd["pickup"] as? String ?? "-"
                let dest = rd["dest_label"] as? String ?? "-"
                let fare = (rd["fare"] as? NSNumber)?.intValue ?? 0
                let title = self.t("Yeni çağrı", "New ride request", "طلب جديد") + (fare > 0 ? " · \(fare) ₺" : "")
                self.notify(id: "call-" + id, title: title, body: pickup + " → " + dest)
                self.ring()
            }
        }
    }

    private func activityTitle(for status: String) -> String {
        switch status {
        case "accepted", "arriving": return t("Sürücün yolda", "Your driver is on the way", "سائقك في الطريق")
        case "arrived": return t("Taksin geldi!", "Your taxi is here", "وصل التاكسي!")
        case "riding": return t("Yolculuk başladı", "Your ride has started", "بدأت الرحلة")
        case "done": return t("Yolculuk tamamlandı", "Ride completed", "اكتملت الرحلة")
        case "cancelled": return t("Yolculuk iptal edildi", "Ride cancelled", "تم إلغاء الرحلة")
        case "expired": return t("Çağrı sona erdi", "Request expired", "انتهى الطلب")
        default: return t("Yolculuk durumu", "Ride status", "حالة الرحلة")
        }
    }

    private func updateRideActivity(title: String, detail: String, status: String, end: Bool = false) {
        guard #available(iOS 16.1, *), !rideId.isEmpty else { return }
        if end { removeLiveActivityToken(for: rideId) }
        RideActivityController.update(rideID: rideId, role: role == .driver ? "driver" : "passenger",
                                      title: title, detail: detail, status: status, end: end)
    }

    private func pollRide() {
        let id = rideId
        guard !id.isEmpty, let q = id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) else { endPassengerWatch(); return }
        request("/api/ride?id=" + q) { [weak self] code, json in
            guard let self = self else { return }
            if code == 401 || code == 403 || code == 404 { self.rideId = ""; self.endPassengerWatch(); return }
            guard code == 200, let ride = json?["ride"] as? [String: Any], let st = ride["status"] as? String else { return }
            let prev = self.rideStatus
            if st == prev { return }
            self.rideStatus = st
            var who = ""
            if let d = ride["driver"] as? [String: Any] {
                who = [d["name"] as? String ?? "", d["plate"] as? String ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
            }
            var title: String?, text = "", end = false
            switch st {
            case "accepted", "arriving":
                if prev != "accepted" && prev != "arriving" { title = self.t("Sürücün yolda", "Your driver is on the way", "سائقك في الطريق"); text = who }
            case "arrived":
                title = self.t("Taksin geldi!", "Your taxi is here!", "وصل التاكسي!")
                text = who.isEmpty ? self.t("Sürücün alış noktasında bekliyor", "Your driver is waiting at the pickup point", "سائقك ينتظرك في نقطة الركوب") : who
            case "done":
                title = self.t("Yolculuk bitti", "Ride finished", "انتهت الرحلة")
                text = self.t("Ödemeyi tamamlamak ve sürücünü puanlamak için dokun", "Tap to complete payment and rate your driver", "اضغط لإتمام الدفع وتقييم سائقك"); end = true
            case "cancelled":
                title = self.t("Çağrı kapandı", "Request closed", "أُغلق الطلب")
                text = self.t("Yeni bir taksi çağırmak için dokun", "Tap to call a new taxi", "اضغط لطلب تاكسي جديد"); end = true
            case "expired":
                title = self.t("Yakında müsait taksi bulunamadı", "No taxi available nearby", "لا يوجد تاكسي متاح بالقرب")
                text = self.t("Tekrar denemek için dokun", "Tap to try again", "اضغط للمحاولة مرة أخرى"); end = true
            default: break
            }
            let activityTitle = title ?? self.activityTitle(for: st)
            let activityDetail = !text.isEmpty ? text : who
            self.updateRideActivity(title: activityTitle, detail: activityDetail, status: st, end: end)
            if let title = title, !prev.isEmpty { self.notify(id: "ride-" + st, title: title, body: text) }
            if end { self.rideId = ""; self.endPassengerWatch() }
        }
    }
}

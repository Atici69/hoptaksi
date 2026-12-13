import SwiftUI
import UIKit
import WebKit
import AVFoundation

/// Sitedeki sayfayı tam ekran gösteren web görünümü + yerel köprü (NativeBridge).
struct WebView: UIViewRepresentable {
    let startURL: URL
    @ObservedObject var state: WebState

    static let cream = UIColor(red: 255 / 255, green: 246 / 255, blue: 227 / 255, alpha: 1)

    /// Uygulama içinde açılmasına izin verilen alan adları: tam eşleşme ya da nokta sınırlı alt alan adı.
    static let ownHosts = ["herotaksi.com.tr"]
    /// Ödeme sağlayıcılarının yönlendirme adresleri ayrı izin listesinde tutulur.
    static let paymentHosts = ["iyzipay.com", "iyzico.com", "sipay.com.tr"]

    /// Yalnız tam eşleşme ya da ".alanadi" ile biten gerçek alt alan adı eşleşir;
    /// "evilherotaksi.com.tr" gibi benzer adlar kabul edilmez (eski hasSuffix kontrolü bunu yakalamıyordu).
    static func hostMatches(_ host: String, _ list: [String]) -> Bool {
        let h = host.lowercased()
        if h.isEmpty { return false }
        return list.contains { h == $0 || h.hasSuffix("." + $0) }
    }
    static func isOwnHost(_ host: String) -> Bool { hostMatches(host, ownHosts) }

    func makeCoordinator() -> Coordinator {
        Coordinator(state: state)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []   // arama sesi ve zil kendiliğinden çalar
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.applicationNameForUserAgent = state.bridge.role == .driver ? "HeroTaksiSurucu-iOS/1.1" : "HeroTaksi-iOS/1.1"
        config.userContentController.addUserScript(state.bridge.userScript)
        config.userContentController.add(state.bridge, name: "hero")

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.isOpaque = false
        webView.backgroundColor = WebView.cream
        webView.scrollView.backgroundColor = WebView.cream
        webView.allowsBackForwardNavigationGestures = true
        state.bridge.webView = webView
        let st = state
        st.bridge.onPageReady = { [weak st] in st?.pageReady() }

        context.coordinator.load(startURL, in: webView)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        if context.coordinator.lastReloadToken != state.reloadToken {
            context.coordinator.lastReloadToken = state.reloadToken
            context.coordinator.load(startURL, in: webView)
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        private let state: WebState
        var lastReloadToken = 0

        init(state: WebState) {
            self.state = state
        }

        func load(_ url: URL, in webView: WKWebView) {
            state.isLoading = true
            state.loadFailed = false
            webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy))
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            state.loadFailed = false
            // Sayfa kendi açılış animasyonunu gösterir; köprü "hazır" demezse en geç 1,5 sn sonra açılır
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.state.pageReady() }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            fail(error)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            fail(error)
        }

        private func fail(_ error: Error) {
            let code = (error as NSError).code
            if code == NSURLErrorCancelled { return }
            state.isLoading = false
            state.loadFailed = true
        }

        // Web içeriği çökerse sayfayı yeniden yükle
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.reload()
        }

        // tel:, whatsapp:, mailto:, harita ve navigasyon bağlantıları sistem uygulamasında açılır;
        // sitenin dışındaki adresler Safari'de açılır.
        func webView(_ webView: WKWebView,
                     decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            let scheme = url.scheme?.lowercased() ?? ""
            if scheme == "http" || scheme == "https" {
                let host = url.host?.lowercased() ?? ""
                let own = WebView.isOwnHost(host) || WebView.hostMatches(host, WebView.paymentHosts)
                    || navigationAction.targetFrame?.isMainFrame == false
                if !own && navigationAction.navigationType == .linkActivated {
                    UIApplication.shared.open(url)
                    decisionHandler(.cancel)
                    return
                }
                decisionHandler(.allow)
                return
            }
            if scheme == "about" || scheme == "blob" || scheme == "data" {
                decisionHandler(.allow)
                return
            }
            UIApplication.shared.open(url)   // tel, mailto, sms, whatsapp, maps, comgooglemaps, yandexnavi, waze …
            decisionHandler(.cancel)
        }

        // Web sayfasının kamera / mikrofon erişimi: güvenilir HTTPS origin'inde; kamera yalnızca sürücü uygulamasında.
        // Android sürücü WebView'ındaki VIDEO_CAPTURE izniyle eşdeğer davranış sağlar.
        @available(iOS 15.0, *)
        func webView(_ webView: WKWebView,
                     requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo,
                     type: WKMediaCaptureType,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            let trusted = origin.protocol.lowercased() == "https"
                && WebView.isOwnHost(origin.host)
                && frame.isMainFrame
            // Kamera yalnız sürücü uygulamasında (selfie, belge); mikrofon iki uygulamada da
            // (uygulama içi sesli arama: "Sürücüyü ara" / "Yolcuyu ara").
            guard trusted else {
                decisionHandler(.deny)
                return
            }
            let media: AVMediaType
            switch type {
            case .camera where state.bridge.role == .driver:
                media = .video
            case .microphone:
                media = .audio
            default:
                decisionHandler(.deny)
                return
            }
            switch AVCaptureDevice.authorizationStatus(for: media) {
            case .authorized:
                decisionHandler(.grant)
            case .denied, .restricted:
                decisionHandler(.deny)
            case .notDetermined:
                AVCaptureDevice.requestAccess(for: media) { granted in
                    DispatchQueue.main.async { decisionHandler(granted ? .grant : .deny) }
                }
            @unknown default:
                decisionHandler(.deny)
            }
        }

        // window.open / target=_blank: sitenin sayfaları aynı ekranda, diğerleri Safari'de
        func webView(_ webView: WKWebView,
                     createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = navigationAction.request.url {
                let host = url.host?.lowercased() ?? ""
                if WebView.isOwnHost(host) { webView.load(URLRequest(url: url)) }
                else { UIApplication.shared.open(url) }
            }
            return nil
        }

        // alert / confirm / prompt (WKWebView kendiliğinden göstermez)
        private func present(_ alert: UIAlertController) {
            var top = UIApplication.shared.connectedScenes
                .compactMap { ($0 as? UIWindowScene)?.windows.first { $0.isKeyWindow } }
                .first?.rootViewController
            while let p = top?.presentedViewController { top = p }
            top?.present(alert, animated: true)
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            let b = state.bridge
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: b.t("Tamam", "OK", "حسنًا"), style: .default) { _ in completionHandler() })
            present(a)
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            let b = state.bridge
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: b.t("Vazgeç", "Cancel", "إلغاء"), style: .cancel) { _ in completionHandler(false) })
            a.addAction(UIAlertAction(title: b.t("Tamam", "OK", "حسنًا"), style: .default) { _ in completionHandler(true) })
            present(a)
        }

        func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
            let b = state.bridge
            let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
            a.addTextField { $0.text = defaultText }
            a.addAction(UIAlertAction(title: b.t("Vazgeç", "Cancel", "إلغاء"), style: .cancel) { _ in completionHandler(nil) })
            a.addAction(UIAlertAction(title: b.t("Tamam", "OK", "حسنًا"), style: .default) { _ in completionHandler(a.textFields?.first?.text) })
            present(a)
        }
    }
}

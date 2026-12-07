import SwiftUI

/// Web kabuğunun durumu (yükleniyor / hata / yeniden yükleme sayacı) ve yerel köprü.
final class WebState: ObservableObject {
    @Published var isLoading = true
    @Published var loadFailed = false
    @Published var reloadToken = 0
    let bridge: NativeBridge

    init(role: AppRole) {
        bridge = NativeBridge(role: role)
    }

    func pageReady() {
        if isLoading { withAnimation(.easeOut(duration: 0.25)) { isLoading = false } }
    }

    func retry() {
        isLoading = true
        loadFailed = false
        reloadToken += 1
    }
}

/// İki uygulamanın ortak ekranı: tam ekran web görünümü + açılış ve bağlantı hatası ekranı.
struct WebShellView: View {
    let startURL: URL

    @StateObject private var state: WebState

    init(startURL: URL, role: AppRole) {
        self.startURL = startURL
        _state = StateObject(wrappedValue: WebState(role: role))
    }

    private let cream = Color(red: 255 / 255, green: 246 / 255, blue: 227 / 255)
    private let ink = Color(red: 31 / 255, green: 27 / 255, blue: 46 / 255)
    private let muted = Color(red: 107 / 255, green: 98 / 255, blue: 118 / 255)
    private let yellow = Color(red: 255 / 255, green: 207 / 255, blue: 51 / 255)

    private var logo: some View {
        HStack(spacing: 0) {
            Text("hero").foregroundColor(ink)
            Text("taksi").foregroundColor(Color(red: 232 / 255, green: 85 / 255, blue: 59 / 255))
        }
        .font(.system(size: 34, weight: .black, design: .rounded))
    }

    var body: some View {
        let b = state.bridge
        ZStack {
            cream.ignoresSafeArea()

            WebView(startURL: startURL, state: state)
                .ignoresSafeArea(.container, edges: .all)
                .opacity(state.isLoading || state.loadFailed ? 0 : 1)

            if state.isLoading && !state.loadFailed {
                VStack(spacing: 18) {
                    logo
                    ProgressView()
                        .progressViewStyle(.circular)
                        .tint(ink)
                        .scaleEffect(1.3)
                    Text(b.t("Şehrin kahramanı geliyor…", "The city's hero is on the way…", "بطل المدينة في الطريق…"))
                        .font(.system(size: 15, weight: .semibold, design: .rounded))
                        .foregroundColor(muted)
                }
            }

            if state.loadFailed {
                VStack(spacing: 16) {
                    logo
                    Text(b.t("Bağlantı kurulamadı", "Couldn't connect", "تعذّر الاتصال"))
                        .font(.system(size: 21, weight: .bold, design: .rounded))
                        .foregroundColor(ink)
                    Text(b.t("İnternet bağlantını kontrol edip tekrar dene.", "Check your internet connection and try again.", "تحقّق من اتصالك بالإنترنت وحاول مرة أخرى."))
                        .font(.system(size: 15))
                        .foregroundColor(muted)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 40)
                    Button {
                        state.retry()
                    } label: {
                        Text(b.t("Tekrar dene", "Try again", "حاول مرة أخرى"))
                            .font(.system(size: 17, weight: .bold, design: .rounded))
                            .foregroundColor(ink)
                            .padding(.horizontal, 30)
                            .padding(.vertical, 14)
                            .background(yellow)
                            .cornerRadius(999)
                    }
                }
            }
        }
        .preferredColorScheme(.light)
        .environment(\.layoutDirection, b.lang == "ar" ? .rightToLeft : .leftToRight)
    }
}

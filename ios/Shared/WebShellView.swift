import SwiftUI

/// Web kabuğunun durumu (yükleniyor / hata / yeniden yükleme sayacı).
final class WebState: ObservableObject {
    @Published var isLoading = true
    @Published var loadFailed = false
    @Published var reloadToken = 0

    func retry() {
        isLoading = true
        loadFailed = false
        reloadToken += 1
    }
}

/// İki uygulamanın ortak ekranı: tam ekran web görünümü + yükleme/hata durumu.
struct WebShellView: View {
    let startURL: URL

    @StateObject private var state = WebState()

    private let background = Color(red: 11 / 255, green: 15 / 255, blue: 20 / 255)
    private let lime = Color(red: 200 / 255, green: 255 / 255, blue: 61 / 255)

    var body: some View {
        ZStack {
            background.ignoresSafeArea()

            WebView(startURL: startURL, state: state)
                .ignoresSafeArea()
                .opacity(state.isLoading && !state.loadFailed ? 0 : 1)

            if state.isLoading && !state.loadFailed {
                VStack(spacing: 16) {
                    ProgressView()
                        .progressViewStyle(.circular)
                        .tint(lime)
                        .scaleEffect(1.4)
                    Text("HeroTaksi yükleniyor…")
                        .font(.system(size: 15, weight: .medium, design: .rounded))
                        .foregroundColor(.white.opacity(0.7))
                }
            }

            if state.loadFailed {
                VStack(spacing: 18) {
                    Text("H")
                        .font(.system(size: 34, weight: .black, design: .rounded))
                        .foregroundColor(background)
                        .frame(width: 72, height: 72)
                        .background(lime)
                        .cornerRadius(20)

                    Text("Bağlantı kurulamadı")
                        .font(.system(size: 20, weight: .bold, design: .rounded))
                        .foregroundColor(.white)

                    Text("İnternet bağlantını kontrol edip tekrar dene.")
                        .font(.system(size: 14))
                        .foregroundColor(.white.opacity(0.65))
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 40)

                    Button {
                        state.retry()
                    } label: {
                        Text("Tekrar dene")
                            .font(.system(size: 16, weight: .semibold, design: .rounded))
                            .foregroundColor(background)
                            .padding(.horizontal, 28)
                            .padding(.vertical, 12)
                            .background(lime)
                            .cornerRadius(14)
                    }
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}

import SwiftUI

/// Şoför uygulaması: sitedeki şoför ekranını gösterir.
@main
struct SoforApp: App {
    private let startURL = URL(string: "https://hop-yozlcr.freebuff.site/sofor")!

    var body: some Scene {
        WindowGroup {
            WebShellView(startURL: startURL)
        }
    }
}

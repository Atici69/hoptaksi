import SwiftUI

/// Yolcu uygulaması: sitedeki yolcu ekranını gösterir.
@main
struct YolcuApp: App {
    private let startURL = URL(string: "https://hop-yozlcr.freebuff.site/")!

    var body: some Scene {
        WindowGroup {
            WebShellView(startURL: startURL)
        }
    }
}

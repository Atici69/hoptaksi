import SwiftUI

/// Sürücü uygulaması: sitedeki sürücü ekranını gösterir.
@main
struct SoforApp: App {
    private let startURL = URL(string: "https://app.herotaksi.com.tr/sofor")!

    var body: some Scene {
        WindowGroup {
            WebShellView(startURL: startURL, role: .driver)
        }
    }
}

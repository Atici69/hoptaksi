import SwiftUI

/// Yolcu uygulaması: sitedeki yolcu ekranını gösterir.
@main
struct YolcuApp: App {
    private let startURL = URL(string: "https://app.herotaksi.com.tr/")!

    var body: some Scene {
        WindowGroup {
            WebShellView(startURL: startURL, role: .passenger)
        }
    }
}

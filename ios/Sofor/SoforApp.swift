import SwiftUI
import UIKit

/// Sürücü uygulaması: sitedeki sürücü ekranını gösterir.
@main
struct SoforApp: App {
    @UIApplicationDelegateAdaptor(PushAppDelegate.self) private var appDelegate
    private let startURL = URL(string: "https://app.herotaksi.com.tr/sofor")!

    var body: some Scene {
        WindowGroup {
            WebShellView(startURL: startURL, role: .driver)
        }
    }
}

import SwiftUI
import UIKit

/// Yolcu uygulaması: sitedeki yolcu ekranını gösterir.
@main
struct YolcuApp: App {
    @UIApplicationDelegateAdaptor(PushAppDelegate.self) private var appDelegate
    private let startURL = URL(string: "https://app.herotaksi.com.tr/")!

    var body: some Scene {
        WindowGroup {
            WebShellView(startURL: startURL, role: .passenger)
        }
    }
}

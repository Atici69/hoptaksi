import ActivityKit
import SwiftUI
import WidgetKit

@available(iOSApplicationExtension 16.1, *)
struct HeroRideLiveActivity: Widget {
    private func localizedRole(_ role: String) -> String {
        let language = (Locale.preferredLanguages.first ?? "tr").lowercased()
        if language.hasPrefix("ar") {
            return role == "driver" ? "سائق" : "راكب"
        }
        if language.hasPrefix("en") {
            return role == "driver" ? "DRIVER" : "PASSENGER"
        }
        return role == "driver" ? "SÜRÜCÜ" : "YOLCU"
    }

    private func localizedStatus(_ status: String) -> String {
        let language = (Locale.preferredLanguages.first ?? "tr").lowercased()
        let labels: [String: (String, String, String)] = [
            "accepted": ("KABUL", "ACCEPTED", "مقبول"),
            "arrived": ("ULAŞTI", "ARRIVED", "وصل"),
            "riding": ("YOLCULUK", "RIDING", "في الرحلة"),
            "done": ("TAMAM", "DONE", "مكتملة"),
            "cancelled": ("İPTAL", "CANCELLED", "ملغاة"),
            "expired": ("SÜRE DOLDU", "EXPIRED", "انتهى الوقت")
        ]
        let value = labels[status] ?? (status, status.uppercased(), status)
        if language.hasPrefix("ar") { return value.2 }
        if language.hasPrefix("en") { return value.1 }
        return value.0
    }

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: HeroRideAttributes.self) { context in
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("HERO TAKSİ").font(.caption.weight(.bold))
                    Spacer()
                    Text(localizedRole(context.attributes.role))
                        .font(.caption2.weight(.semibold))
                }
                Text(context.state.title).font(.headline)
                Text(context.state.detail).font(.subheadline).lineLimit(2)
            }
            .padding()
            .activityBackgroundTint(Color(red: 0.05, green: 0.12, blue: 0.25))
            .activitySystemActionForegroundColor(.white)
            .foregroundStyle(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: "car.fill").font(.title2)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(localizedStatus(context.state.status)).font(.caption2).lineLimit(1)
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(context.state.title).font(.headline).lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Text(context.state.detail).font(.caption).lineLimit(2)
                }
            } compactLeading: {
                Image(systemName: "car.fill")
            } compactTrailing: {
                Text(context.state.status == "done" ? "✓" : "•")
            } minimal: {
                Image(systemName: "car.fill")
            }
            .keylineTint(.orange)
        }
    }
}

@available(iOSApplicationExtension 16.1, *)
@main
struct HeroRideWidgetBundle: WidgetBundle {
    var body: some Widget {
        HeroRideLiveActivity()
    }
}

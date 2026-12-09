import ActivityKit
import Foundation

/// Starts, updates and ends the app's current ride Live Activity.
/// ActivityKit is available from iOS 16.1; callers must availability-check.
extension Notification.Name {
    static let heroLiveActivityTokenDidChange = Notification.Name("HeroTaksiLiveActivityTokenDidChange")
}

enum RideActivityController {
    @MainActor private static var observedActivityIDs = Set<String>()

    @available(iOS 16.1, *)
    @MainActor
    private static func observePushTokenUpdates(for activity: Activity<HeroRideAttributes>) {
        guard !observedActivityIDs.contains(activity.id) else { return }
        observedActivityIDs.insert(activity.id)
        Task {
            for await tokenData in activity.pushTokenUpdates {
                guard let tokenData = tokenData else { continue }
                let token = tokenData.map { String(format: "%02x", $0) }.joined()
                NotificationCenter.default.post(
                    name: .heroLiveActivityTokenDidChange,
                    object: nil,
                    userInfo: ["token": token, "rideID": activity.attributes.rideID, "role": activity.attributes.role]
                )
            }
        }
    }
    @available(iOS 16.1, *)
    static func update(rideID: String, role: String, title: String, detail: String, status: String, end: Bool = false) {
        Task { @MainActor in
            let state = HeroRideAttributes.ContentState(
                status: status,
                title: title,
                detail: detail,
                updatedAt: Date()
            )
            let existing = Activity<HeroRideAttributes>.activities.first { $0.attributes.rideID == rideID }
            if let existing { observePushTokenUpdates(for: existing) }
            if end {
                for activity in Activity<HeroRideAttributes>.activities where activity.attributes.rideID == rideID {
                    await activity.end(using: state, dismissalPolicy: .after(Date().addingTimeInterval(60)))
                }
                return
            }
            if let existing {
                await existing.update(using: state)
                return
            }
            guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
            let attributes = HeroRideAttributes(rideID: rideID, role: role, brand: "Hero Taksi")
            do {
                _ = try Activity.request(
                    attributes: attributes,
                    contentState: state,
                    pushType: .token
                )
                observePushTokenUpdates(for: Activity<HeroRideAttributes>.activities.first { $0.attributes.rideID == rideID }!)
            } catch {
                NSLog("HeroTaksi Live Activity could not start: %@", error.localizedDescription)
            }
        }
    }
}

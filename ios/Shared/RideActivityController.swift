import ActivityKit
import Foundation

/// Starts, updates and ends the app's current ride Live Activity.
/// ActivityKit is available from iOS 16.1; callers must availability-check.
enum RideActivityController {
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
                    pushType: nil
                )
            } catch {
                NSLog("HeroTaksi Live Activity could not start: %@", error.localizedDescription)
            }
        }
    }
}

import ActivityKit
import Foundation

/// Shared ActivityKit payload used by passenger and driver Live Activities.
@available(iOS 16.1, *)
struct HeroRideAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var status: String
        var title: String
        var detail: String
        var updatedAt: Date
    }

    var rideID: String
    var role: String
    var brand: String
}

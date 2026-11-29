import WidgetKit
import UIKit

public struct DooduoWidgetEntry: TimelineEntry {
    public let date: Date
    public let snapshot: DooduoWidgetSnapshot
    public let previewImage: UIImage?
    public let isPlaceholder: Bool

    public var deepLinkURL: URL {
        snapshot.safeDeepLinkURL
    }
}

/// WidgetKit TimelineProvider that loads authorized cached state from
/// `group.com.dooduo.shared` and respects iOS timeline refresh budgets.
/// Note: iOS does not guarantee instant background refreshes; push notifications
/// remain the immediate delivery signal while WidgetCenter reloads refresh the
/// persistent home-screen canvas when permitted by iOS.
public struct DooduoTimelineProvider: TimelineProvider {
    public init() {}

    public func placeholder(in context: Context) -> DooduoWidgetEntry {
        DooduoWidgetEntry(
            date: Date(),
            snapshot: .empty(),
            previewImage: nil,
            isPlaceholder: true
        )
    }

    public func getSnapshot(in context: Context, completion: @escaping (DooduoWidgetEntry) -> Void) {
        completion(loadCurrentEntry(isPreview: context.isPreview))
    }

    public func getTimeline(in context: Context, completion: @escaping (Timeline<DooduoWidgetEntry>) -> Void) {
        let entry = loadCurrentEntry(isPreview: false)
        // Schedule a polite 30-minute refresh policy respecting WidgetKit daily budgets.
        // Immediate reloads are triggered by the main app via WidgetCenter.shared.reloadTimelines.
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: 30, to: Date())
            ?? Date().addingTimeInterval(1800)
        let timeline = Timeline(entries: [entry], policy: .after(nextRefresh))
        completion(timeline)
    }

    private func loadCurrentEntry(isPreview: Bool) -> DooduoWidgetEntry {
        let rawSnapshot = DooduoSharedContainer.loadSnapshot()
        let image: UIImage? = rawSnapshot.status == "ready"
            ? DooduoSharedContainer.loadCachedImage(fileName: rawSnapshot.cachedImageFileName)
            : nil

        // If snapshot says ready but the local cached image was evicted, downgrade cleanly
        let effectiveSnapshot: DooduoWidgetSnapshot
        if rawSnapshot.status == "ready" && image == nil {
            effectiveSnapshot = DooduoWidgetSnapshot(
                schemaVersion: rawSnapshot.schemaVersion,
                status: "image_missing",
                connectionId: rawSnapshot.connectionId,
                recipientId: rawSnapshot.recipientId,
                doodleId: rawSnapshot.doodleId,
                deliveryId: rawSnapshot.deliveryId,
                senderId: rawSnapshot.senderId,
                senderName: rawSnapshot.senderName,
                caption: rawSnapshot.caption,
                backgroundTheme: rawSnapshot.backgroundTheme,
                cachedImageFileName: nil,
                deepLink: rawSnapshot.deepLink,
                revision: rawSnapshot.revision,
                deliveredAt: rawSnapshot.deliveredAt,
                isUnread: rawSnapshot.isUnread,
                updatedAt: rawSnapshot.updatedAt,
                message: DooduoWidgetSnapshot.imageMissingCopy
            )
        } else {
            effectiveSnapshot = rawSnapshot
        }

        return DooduoWidgetEntry(
            date: Date(),
            snapshot: effectiveSnapshot,
            previewImage: image,
            isPlaceholder: isPreview
        )
    }
}

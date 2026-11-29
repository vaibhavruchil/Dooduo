import Foundation
import UIKit

/// Canonical shared snapshot model read by the iOS WidgetKit extension from
/// App Group `group.com.dooduo.shared` without requiring the React Native JS runtime.
///
/// Security invariants:
/// - Contains zero Supabase service-role keys, session tokens, or private URLs.
/// - Image cache lookups are strictly confined inside `widget_cache/` inside the App Group container.
/// - Cleared atomically when the user signs out or disconnects from their partner.
public struct DooduoWidgetSnapshot: Codable, Equatable {
    public let schemaVersion: Int
    public let status: String
    public let connectionId: String?
    public let recipientId: String?
    public let doodleId: String?
    public let deliveryId: String?
    public let senderId: String?
    public let senderName: String?
    public let caption: String?
    public let backgroundTheme: String
    public let cachedImageFileName: String?
    public let deepLink: String
    public let revision: Int
    public let deliveredAt: String?
    public let isUnread: Bool
    public let updatedAt: String
    public let message: String?

    public static let appGroupIdentifier = "group.com.dooduo.shared"
    public static let widgetKind = "DooduoLatestDoodleWidget"
    public static let snapshotFileName = "dooduo_widget_snapshot.json"
    public static let cacheFolderName = "widget_cache"

    public static let emptyCopy = "A little space waiting for a little surprise."
    public static let disconnectedCopy = "Connect with your person in Dooduo to share doodles here."
    public static let signedOutCopy = "Sign in to Dooduo to view your private space."
    public static let imageMissingCopy = "Tap to open and view this doodle inside Dooduo."

    public var safeDeepLinkURL: URL {
        if deepLink.hasPrefix("dooduo://doodle/"),
           let candidate = URL(string: deepLink) {
            return candidate
        }
        return URL(string: "dooduo://home")!
    }

    public static func empty() -> DooduoWidgetSnapshot {
        DooduoWidgetSnapshot(
            schemaVersion: 1,
            status: "empty",
            connectionId: nil,
            recipientId: nil,
            doodleId: nil,
            deliveryId: nil,
            senderId: nil,
            senderName: nil,
            caption: nil,
            backgroundTheme: "cream",
            cachedImageFileName: nil,
            deepLink: "dooduo://home",
            revision: 0,
            deliveredAt: nil,
            isUnread: false,
            updatedAt: ISO8601DateFormatter().string(from: Date()),
            message: emptyCopy
        )
    }

    public static func errorSnapshot(_ text: String) -> DooduoWidgetSnapshot {
        DooduoWidgetSnapshot(
            schemaVersion: 1,
            status: "error",
            connectionId: nil,
            recipientId: nil,
            doodleId: nil,
            deliveryId: nil,
            senderId: nil,
            senderName: nil,
            caption: nil,
            backgroundTheme: "cream",
            cachedImageFileName: nil,
            deepLink: "dooduo://home",
            revision: 0,
            deliveredAt: nil,
            isUnread: false,
            updatedAt: ISO8601DateFormatter().string(from: Date()),
            message: text
        )
    }
}

public enum DooduoSharedContainer {
    private static let safeFileRegex = try! NSRegularExpression(
        pattern: "^[a-zA-Z0-9_-]{4,120}\\.(png|webp|jpg|jpeg)$"
    )

    public static func containerURL() -> URL? {
        FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: DooduoWidgetSnapshot.appGroupIdentifier
        )
    }

    public static func cacheDirectoryURL() -> URL? {
        guard let root = containerURL() else { return nil }
        let dir = root.appendingPathComponent(DooduoWidgetSnapshot.cacheFolderName, isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(
                at: dir,
                withIntermediateDirectories: true,
                attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
            )
        }
        return dir
    }

    public static func isSafeCacheFileName(_ name: String?) -> Bool {
        guard let name = name, !name.isEmpty else { return false }
        let range = NSRange(location: 0, length: name.utf16.count)
        return safeFileRegex.firstMatch(in: name, options: [], range: range) != nil
    }

    public static func loadSnapshot() -> DooduoWidgetSnapshot {
        guard let root = containerURL() else {
            return .errorSnapshot("App Group group.com.dooduo.shared is not configured.")
        }
        let fileURL = root.appendingPathComponent(DooduoWidgetSnapshot.snapshotFileName)
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            return .empty()
        }
        do {
            let data = try Data(contentsOf: fileURL)
            return try JSONDecoder().decode(DooduoWidgetSnapshot.self, from: data)
        } catch {
            return .errorSnapshot("Open Dooduo to refresh your latest doodle.")
        }
    }

    public static func loadCachedImage(fileName: String?) -> UIImage? {
        guard isSafeCacheFileName(fileName),
              let validName = fileName,
              let cacheDir = cacheDirectoryURL() else {
            return nil
        }

        let targetURL = cacheDir.appendingPathComponent(validName).standardizedFileURL
        let basePrefix = cacheDir.standardizedFileURL.path + "/"
        guard targetURL.path.hasPrefix(basePrefix),
              FileManager.default.fileExists(atPath: targetURL.path),
              let data = try? Data(contentsOf: targetURL) else {
            return nil
        }

        return UIImage(data: data)
    }
}

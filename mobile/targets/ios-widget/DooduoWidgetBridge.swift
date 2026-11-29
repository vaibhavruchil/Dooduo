import Foundation
import WidgetKit
import React

/// Main-app Native Bridge exposing atomic App Group (`group.com.dooduo.shared`)
/// writes, logout/disconnect cache purges, and WidgetCenter timeline reloads to
/// the Expo React Native app.
@objc(DooduoWidgetBridge)
class DooduoWidgetBridge: NSObject {

    private let appGroupId = "group.com.dooduo.shared"
    private let widgetKind = "DooduoLatestDoodleWidget"
    private let snapshotFileName = "dooduo_widget_snapshot.json"
    private let cacheFolderName = "widget_cache"
    private let safeFileRegex = try! NSRegularExpression(
        pattern: "^[a-zA-Z0-9_-]{4,120}\\.(png|webp|jpg|jpeg)$"
    )

    @objc static func requiresMainQueueSetup() -> Bool {
        return false
    }

    private func containerURL() -> URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId)
    }

    private func isSafeFileName(_ name: String?) -> Bool {
        guard let name = name, !name.isEmpty else { return false }
        let range = NSRange(location: 0, length: name.utf16.count)
        return safeFileRegex.firstMatch(in: name, options: [], range: range) != nil
    }

    @objc(setWidgetSnapshot:localImagePath:targetFileName:resolver:rejecter:)
    func setWidgetSnapshot(
        _ snapshotJson: String,
        localImagePath: String?,
        targetFileName: String?,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let root = containerURL() else {
            reject("APP_GROUP_MISSING", "App Group \(appGroupId) is unavailable.", nil)
            return
        }

        do {
            let fm = FileManager.default
            let cacheDir = root.appendingPathComponent(cacheFolderName, isDirectory: true)
            if !fm.fileExists(atPath: cacheDir.path) {
                try fm.createDirectory(
                    at: cacheDir,
                    withIntermediateDirectories: true,
                    attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
                )
            }

            if let sourceRaw = localImagePath,
               !sourceRaw.isEmpty,
               isSafeFileName(targetFileName),
               let safeTarget = targetFileName {
                let cleanSource = sourceRaw.replacingOccurrences(of: "file://", with: "")
                let sourceURL = URL(fileURLWithPath: cleanSource)
                let destURL = cacheDir.appendingPathComponent(safeTarget).standardizedFileURL
                let basePrefix = cacheDir.standardizedFileURL.path + "/"

                if destURL.path.hasPrefix(basePrefix), fm.fileExists(atPath: sourceURL.path) {
                    // Remove stale cached previews before storing the latest preview
                    if let existing = try? fm.contentsOfDirectory(at: cacheDir, includingPropertiesForKeys: nil) {
                        for item in existing where item.lastPathComponent != safeTarget {
                            try? fm.removeItem(at: item)
                        }
                    }
                    let imageData = try Data(contentsOf: sourceURL)
                    try imageData.write(to: destURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                }
            }

            let snapshotURL = root.appendingPathComponent(snapshotFileName)
            guard let jsonData = snapshotJson.data(using: .utf8) else {
                reject("INVALID_JSON", "Could not encode widget snapshot UTF-8.", nil)
                return
            }
            try jsonData.write(to: snapshotURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])

            WidgetCenter.shared.reloadTimelines(ofKind: widgetKind)
            resolve(true)
        } catch {
            reject("WIDGET_WRITE_FAILED", error.localizedDescription, error)
        }
    }

    @objc(clearWidgetCache:resolver:rejecter:)
    func clearWidgetCache(
        _ reason: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard let root = containerURL() else {
            resolve(false)
            return
        }

        do {
            let fm = FileManager.default
            let cacheDir = root.appendingPathComponent(cacheFolderName, isDirectory: true)
            if let files = try? fm.contentsOfDirectory(at: cacheDir, includingPropertiesForKeys: nil) {
                for file in files {
                    try? fm.removeItem(at: file)
                }
            }

            let safeStatus = reason == "disconnected" ? "disconnected" : "signed_out"
            let message = safeStatus == "disconnected"
                ? "Connect with your person in Dooduo to share doodles here."
                : "Sign in to Dooduo to view your private space."

            let payload: [String: Any] = [
                "schemaVersion": 1,
                "status": safeStatus,
                "backgroundTheme": "cream",
                "deepLink": "dooduo://home",
                "revision": Int(Date().timeIntervalSince1970),
                "isUnread": false,
                "updatedAt": ISO8601DateFormatter().string(from: Date()),
                "message": message
            ]

            let data = try JSONSerialization.data(withJSONObject: payload, options: [])
            let snapshotURL = root.appendingPathComponent(snapshotFileName)
            try data.write(to: snapshotURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])

            WidgetCenter.shared.reloadTimelines(ofKind: widgetKind)
            resolve(true)
        } catch {
            reject("WIDGET_CLEAR_FAILED", error.localizedDescription, error)
        }
    }

    @objc(reloadWidgets:rejecter:)
    func reloadWidgets(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        WidgetCenter.shared.reloadTimelines(ofKind: widgetKind)
        resolve(true)
    }

    @objc(getInstalledWidgetCount:rejecter:)
    func getInstalledWidgetCount(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        WidgetCenter.shared.getCurrentConfigurations { result in
            switch result {
            case .success(let infos):
                let count = infos.filter { $0.kind == self.widgetKind }.count
                resolve(count)
            case .failure:
                resolve(0)
            }
        }
    }
}

import SwiftUI
import WidgetKit

private struct DooduoPalette {
    let background: Color
    let cardSurface: Color
    let ink: Color
    let inkMuted: Color
    let accent: Color
    let badgeBg: Color

    static func resolve(theme: String, scheme: ColorScheme) -> DooduoPalette {
        if scheme == .dark {
            let bg: Color
            switch theme {
            case "blush": bg = Color(red: 0.17, green: 0.12, blue: 0.15)
            case "lavender": bg = Color(red: 0.14, green: 0.13, blue: 0.18)
            case "mint": bg = Color(red: 0.12, green: 0.16, blue: 0.14)
            default: bg = Color(red: 0.13, green: 0.12, blue: 0.15)
            }
            return DooduoPalette(
                background: bg,
                cardSurface: Color(red: 0.17, green: 0.15, blue: 0.20),
                ink: Color(red: 0.96, green: 0.94, blue: 0.97),
                inkMuted: Color(red: 0.72, green: 0.68, blue: 0.76),
                accent: Color(red: 0.91, green: 0.56, blue: 0.66),
                badgeBg: Color(red: 0.24, green: 0.15, blue: 0.19)
            )
        } else {
            let bg: Color
            switch theme {
            case "blush": bg = Color(red: 0.99, green: 0.93, blue: 0.95)
            case "lavender": bg = Color(red: 0.95, green: 0.93, blue: 0.99)
            case "mint": bg = Color(red: 0.93, green: 0.97, blue: 0.95)
            case "white": bg = .white
            default: bg = Color(red: 0.98, green: 0.96, blue: 0.93)
            }
            return DooduoPalette(
                background: bg,
                cardSurface: .white,
                ink: Color(red: 0.15, green: 0.13, blue: 0.18),
                inkMuted: Color(red: 0.42, green: 0.38, blue: 0.46),
                accent: Color(red: 0.66, green: 0.24, blue: 0.36),
                badgeBg: Color(red: 0.97, green: 0.89, blue: 0.92)
            )
        }
    }
}

public struct DooduoWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme

    public let entry: DooduoWidgetEntry

    public init(entry: DooduoWidgetEntry) {
        self.entry = entry
    }

    public var body: some View {
        let palette = DooduoPalette.resolve(
            theme: entry.snapshot.backgroundTheme,
            scheme: colorScheme
        )

        Group {
            if entry.snapshot.status == "ready", let image = entry.previewImage {
                switch family {
                case .systemSmall:
                    smallDoodleView(image: image, palette: palette)
                case .systemMedium:
                    mediumDoodleView(image: image, palette: palette)
                default:
                    largeDoodleView(image: image, palette: palette)
                }
            } else {
                stateCardView(palette: palette)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(family == .systemSmall ? 10 : 14)
        .containerBackground(for: .widget) {
            palette.background
        }
        .widgetURL(entry.deepLinkURL)
    }

    private func smallDoodleView(image: UIImage, palette: DooduoPalette) -> some View {
        VStack(spacing: 6) {
            Image(uiImage: image)
                .resizable()
                .scaledToFill()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(palette.cardSurface)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))

            HStack(spacing: 4) {
                Text(entry.snapshot.senderName ?? "Partner")
                    .font(.system(size: 11, weight: .semibold, design: .rounded))
                    .foregroundColor(palette.ink)
                    .lineLimit(1)
                Spacer()
                if entry.snapshot.isUnread {
                    Circle()
                        .fill(palette.accent)
                        .frame(width: 7, height: 7)
                }
            }
        }
    }

    private func mediumDoodleView(image: UIImage, palette: DooduoPalette) -> some View {
        HStack(spacing: 12) {
            Image(uiImage: image)
                .resizable()
                .scaledToFill()
                .frame(width: 116)
                .frame(maxHeight: .infinity)
                .background(palette.cardSurface)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))

            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 4) {
                    Image(systemName: "heart.fill")
                        .font(.system(size: 9))
                        .foregroundColor(palette.accent)
                    Text(entry.snapshot.isUnread ? "New surprise" : "Latest doodle")
                        .font(.system(size: 10, weight: .bold, design: .rounded))
                        .foregroundColor(palette.accent)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(palette.badgeBg)
                .clipShape(Capsule())

                Text("From \(entry.snapshot.senderName ?? "your partner")")
                    .font(.system(size: 15, weight: .bold, design: .serif))
                    .foregroundColor(palette.ink)
                    .lineLimit(1)

                if let caption = entry.snapshot.caption, !caption.isEmpty {
                    Text("“\(caption)”")
                        .font(.system(size: 12, weight: .regular))
                        .foregroundColor(palette.inkMuted)
                        .lineLimit(2)
                }

                Spacer(minLength: 0)

                Text("Tap to open & reply")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(palette.accent)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func largeDoodleView(image: UIImage, palette: DooduoPalette) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("From \(entry.snapshot.senderName ?? "your partner")")
                    .font(.system(size: 15, weight: .bold, design: .serif))
                    .foregroundColor(palette.ink)
                    .lineLimit(1)
                Spacer()
                Text(entry.snapshot.isUnread ? "New" : "Dooduo")
                    .font(.system(size: 10, weight: .bold, design: .rounded))
                    .foregroundColor(palette.accent)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(palette.badgeBg)
                    .clipShape(Capsule())
            }

            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(palette.cardSurface)
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))

            HStack {
                Text(entry.snapshot.caption ?? "Tap to open in Dooduo and reply")
                    .font(.system(size: 12))
                    .foregroundColor(palette.inkMuted)
                    .lineLimit(1)
                Spacer()
                Image(systemName: "sparkles")
                    .font(.system(size: 12))
                    .foregroundColor(palette.accent)
            }
        }
    }

    private func stateCardView(palette: DooduoPalette) -> some View {
        let content: (icon: String, badge: String, title: String, subtitle: String) = {
            switch entry.snapshot.status {
            case "image_missing":
                return (
                    "envelope.open.fill",
                    entry.snapshot.isUnread ? "New" : "Dooduo",
                    entry.snapshot.senderName.map { "From \($0)" } ?? "New doodle ready",
                    entry.snapshot.message ?? DooduoWidgetSnapshot.imageMissingCopy
                )
            case "disconnected":
                return (
                    "person.2.slash",
                    "Dooduo",
                    "Not connected",
                    entry.snapshot.message ?? DooduoWidgetSnapshot.disconnectedCopy
                )
            case "signed_out":
                return (
                    "lock.fill",
                    "Private",
                    "Dooduo",
                    entry.snapshot.message ?? DooduoWidgetSnapshot.signedOutCopy
                )
            case "error":
                return (
                    "arrow.clockwise",
                    "Dooduo",
                    "Tap to refresh",
                    entry.snapshot.message ?? "Open Dooduo to load your latest doodle."
                )
            default:
                return (
                    "heart.text.square",
                    "For two",
                    "Dooduo",
                    entry.snapshot.message ?? DooduoWidgetSnapshot.emptyCopy
                )
            }
        }()

        return VStack(spacing: family == .systemSmall ? 6 : 8) {
            HStack(spacing: 4) {
                Image(systemName: content.icon)
                    .font(.system(size: 10))
                Text(content.badge)
                    .font(.system(size: 10, weight: .bold, design: .rounded))
            }
            .foregroundColor(palette.accent)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(palette.badgeBg)
            .clipShape(Capsule())

            Text(content.title)
                .font(.system(size: family == .systemSmall ? 13 : 16, weight: .bold, design: .serif))
                .foregroundColor(palette.ink)
                .multilineTextAlignment(.center)
                .lineLimit(1)

            Text(content.subtitle)
                .font(.system(size: family == .systemSmall ? 11 : 12))
                .foregroundColor(palette.inkMuted)
                .multilineTextAlignment(.center)
                .lineLimit(family == .systemSmall ? 3 : 4)
        }
        .padding(4)
    }
}

import WidgetKit
import SwiftUI

public struct DooduoLatestDoodleWidget: Widget {
    public let kind: String = DooduoWidgetSnapshot.widgetKind

    public init() {}

    public var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: DooduoTimelineProvider()) { entry in
            DooduoWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("Dooduo")
        .description("See the latest doodle from your connected person right on your home screen.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

@main
struct DooduoWidgetBundle: WidgetBundle {
    var body: some Widget {
        DooduoLatestDoodleWidget()
    }
}

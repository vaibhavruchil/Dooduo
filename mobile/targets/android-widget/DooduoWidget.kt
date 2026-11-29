package com.dooduo.app.widget

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle

/**
 * Native Android Jetpack Glance Home-Screen Widget for Dooduo.
 * Supports Small (2x2), Medium (4x2), and Large (4x4) responsive layouts,
 * adaptive light/dark pastel themes, warm empty/disconnected/error states,
 * and direct deep linking into dooduo://doodle/{id}.
 */
class DooduoWidget : GlanceAppWidget() {

    companion object {
        private val SMALL_SIZE = DpSize(130.dp, 130.dp)
        private val MEDIUM_SIZE = DpSize(250.dp, 130.dp)
        private val LARGE_SIZE = DpSize(250.dp, 250.dp)
    }

    override val sizeMode: SizeMode = SizeMode.Responsive(
        setOf(SMALL_SIZE, MEDIUM_SIZE, LARGE_SIZE)
    )

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snapshot = DooduoWidgetSnapshot.load(context)
        val bitmap = if (snapshot.status == "ready") {
            DooduoWidgetSnapshot.loadDownsampledBitmap(context, snapshot.cachedImageFileName)
        } else {
            null
        }

        provideContent {
            val size = LocalSize.current
            DooduoWidgetSurface(
                context = context,
                snapshot = snapshot,
                bitmap = bitmap,
                size = size
            )
        }
    }
}

private data class DooduoWidgetPalette(
    val canvasBg: ColorProvider,
    val cardBg: ColorProvider,
    val ink: ColorProvider,
    val inkMuted: ColorProvider,
    val accent: ColorProvider,
    val badgeBg: ColorProvider
)

private fun paletteForTheme(theme: String): DooduoWidgetPalette {
    val lightCanvas = when (theme) {
        "blush" -> Color(0xFFFCEEF2)
        "lavender" -> Color(0xFFF2EEFC)
        "mint" -> Color(0xFFEEF7F1)
        "white" -> Color(0xFFFFFFFF)
        "grid" -> Color(0xFFFAF9F7)
        else -> Color(0xFFFAF6EE)
    }
    val darkCanvas = when (theme) {
        "blush" -> Color(0xFF2B1F25)
        "lavender" -> Color(0xFF23202E)
        "mint" -> Color(0xFF1E2A24)
        else -> Color(0xFF211E26)
    }

    return DooduoWidgetPalette(
        canvasBg = ColorProvider(day = lightCanvas, night = darkCanvas),
        cardBg = ColorProvider(day = Color(0xFFFFFFFF), night = Color(0xFF2A2632)),
        ink = ColorProvider(day = Color(0xFF25212E), night = Color(0xFFF5F1F8)),
        inkMuted = ColorProvider(day = Color(0xFF6B6275), night = Color(0xFFB7AEC2)),
        accent = ColorProvider(day = Color(0xFFA83C5B), night = Color(0xFFE98FA8)),
        badgeBg = ColorProvider(day = Color(0xFFF7E4EA), night = Color(0xFF3E2630))
    )
}

@Composable
private fun DooduoWidgetSurface(
    context: Context,
    snapshot: DooduoWidgetSnapshot,
    bitmap: Bitmap?,
    size: DpSize
) {
    val palette = paletteForTheme(snapshot.backgroundTheme)
    val deepLinkIntent = Intent(Intent.ACTION_VIEW, Uri.parse(snapshot.deepLink)).apply {
        `package` = context.packageName
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }

    val isMedium = size.width >= 220.dp && size.height < 220.dp
    val isLarge = size.width >= 220.dp && size.height >= 220.dp

    Box(
        modifier = GlanceModifier
            .fillMaxSize()
            .cornerRadius(24.dp)
            .background(palette.canvasBg)
            .clickable(actionStartActivity(deepLinkIntent))
            .padding(12.dp)
    ) {
        when {
            snapshot.status == "ready" && bitmap != null -> {
                if (isMedium) {
                    MediumDoodleLayout(snapshot, bitmap, palette)
                } else if (isLarge) {
                    LargeDoodleLayout(snapshot, bitmap, palette)
                } else {
                    SmallDoodleLayout(snapshot, bitmap, palette)
                }
            }
            snapshot.status == "ready" || snapshot.status == "image_missing" -> {
                FallbackStateLayout(
                    title = snapshot.senderName?.let { "From $it" } ?: "New doodle ready",
                    body = snapshot.message ?: DooduoWidgetSnapshot.IMAGE_MISSING_COPY,
                    badge = if (snapshot.isUnread) "New" else "Dooduo",
                    palette = palette,
                    compact = !isMedium && !isLarge
                )
            }
            snapshot.status == "disconnected" -> {
                FallbackStateLayout(
                    title = "Not connected",
                    body = snapshot.message ?: DooduoWidgetSnapshot.DISCONNECTED_COPY,
                    badge = "Dooduo",
                    palette = palette,
                    compact = !isMedium && !isLarge
                )
            }
            snapshot.status == "signed_out" -> {
                FallbackStateLayout(
                    title = "Dooduo",
                    body = snapshot.message ?: DooduoWidgetSnapshot.SIGNED_OUT_COPY,
                    badge = "Private",
                    palette = palette,
                    compact = !isMedium && !isLarge
                )
            }
            snapshot.status == "error" -> {
                FallbackStateLayout(
                    title = "Tap to refresh",
                    body = snapshot.message ?: "Open Dooduo to load your latest doodle.",
                    badge = "Dooduo",
                    palette = palette,
                    compact = !isMedium && !isLarge
                )
            }
            else -> {
                FallbackStateLayout(
                    title = "Dooduo",
                    body = snapshot.message ?: DooduoWidgetSnapshot.EMPTY_COPY,
                    badge = "For two",
                    palette = palette,
                    compact = !isMedium && !isLarge
                )
            }
        }
    }
}

@Composable
private fun SmallDoodleLayout(
    snapshot: DooduoWidgetSnapshot,
    bitmap: Bitmap,
    palette: DooduoWidgetPalette
) {
    Column(modifier = GlanceModifier.fillMaxSize()) {
        Box(
            modifier = GlanceModifier
                .defaultWeight()
                .fillMaxWidth()
                .cornerRadius(16.dp)
                .background(palette.cardBg)
        ) {
            Image(
                provider = ImageProvider(bitmap),
                contentDescription = "Latest doodle from ${snapshot.senderName ?: "your partner"}",
                contentScale = ContentScale.Crop,
                modifier = GlanceModifier.fillMaxSize().cornerRadius(16.dp)
            )
        }
        Spacer(modifier = GlanceModifier.height(6.dp))
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = snapshot.senderName ?: "Partner",
                maxLines = 1,
                style = TextStyle(
                    color = palette.ink,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium
                ),
                modifier = GlanceModifier.defaultWeight()
            )
            if (snapshot.isUnread) {
                Box(
                    modifier = GlanceModifier
                        .size(8.dp)
                        .cornerRadius(4.dp)
                        .background(palette.accent)
                ) {}
            }
        }
    }
}

@Composable
private fun MediumDoodleLayout(
    snapshot: DooduoWidgetSnapshot,
    bitmap: Bitmap,
    palette: DooduoWidgetPalette
) {
    Row(
        modifier = GlanceModifier.fillMaxSize(),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = GlanceModifier
                .fillMaxHeight()
                .width(116.dp)
                .cornerRadius(16.dp)
                .background(palette.cardBg)
        ) {
            Image(
                provider = ImageProvider(bitmap),
                contentDescription = "Latest doodle from ${snapshot.senderName ?: "your partner"}",
                contentScale = ContentScale.Crop,
                modifier = GlanceModifier.fillMaxSize().cornerRadius(16.dp)
            )
        }
        Spacer(modifier = GlanceModifier.width(12.dp))
        Column(
            modifier = GlanceModifier.defaultWeight().fillMaxHeight(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = GlanceModifier
                    .cornerRadius(10.dp)
                    .background(palette.badgeBg)
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text(
                    text = if (snapshot.isUnread) "New surprise" else "Latest doodle",
                    style = TextStyle(
                        color = palette.accent,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold
                    )
                )
            }
            Spacer(modifier = GlanceModifier.height(6.dp))
            Text(
                text = "From ${snapshot.senderName ?: "your partner"}",
                maxLines = 1,
                style = TextStyle(
                    color = palette.ink,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold
                )
            )
            if (!snapshot.caption.isNullOrBlank()) {
                Spacer(modifier = GlanceModifier.height(3.dp))
                Text(
                    text = snapshot.caption,
                    maxLines = 2,
                    style = TextStyle(
                        color = palette.inkMuted,
                        fontSize = 12.sp
                    )
                )
            }
            Spacer(modifier = GlanceModifier.height(4.dp))
            Text(
                text = "Tap to open & reply",
                style = TextStyle(
                    color = palette.accent,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium
                )
            )
        }
    }
}

@Composable
private fun LargeDoodleLayout(
    snapshot: DooduoWidgetSnapshot,
    bitmap: Bitmap,
    palette: DooduoWidgetPalette
) {
    Column(modifier = GlanceModifier.fillMaxSize()) {
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "From ${snapshot.senderName ?: "your partner"}",
                maxLines = 1,
                style = TextStyle(
                    color = palette.ink,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold
                ),
                modifier = GlanceModifier.defaultWeight()
            )
            Box(
                modifier = GlanceModifier
                    .cornerRadius(10.dp)
                    .background(palette.badgeBg)
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text(
                    text = if (snapshot.isUnread) "New" else "Dooduo",
                    style = TextStyle(
                        color = palette.accent,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold
                    )
                )
            }
        }
        Spacer(modifier = GlanceModifier.height(8.dp))
        Box(
            modifier = GlanceModifier
                .defaultWeight()
                .fillMaxWidth()
                .cornerRadius(18.dp)
                .background(palette.cardBg)
        ) {
            Image(
                provider = ImageProvider(bitmap),
                contentDescription = "Latest doodle from ${snapshot.senderName ?: "your partner"}",
                contentScale = ContentScale.Fit,
                modifier = GlanceModifier.fillMaxSize().cornerRadius(18.dp)
            )
        }
        Spacer(modifier = GlanceModifier.height(8.dp))
        Text(
            text = snapshot.caption ?: "Tap to open in Dooduo and reply with a doodle",
            maxLines = 1,
            style = TextStyle(
                color = palette.inkMuted,
                fontSize = 12.sp
            )
        )
    }
}

@Composable
private fun FallbackStateLayout(
    title: String,
    body: String,
    badge: String,
    palette: DooduoWidgetPalette,
    compact: Boolean
) {
    Column(
        modifier = GlanceModifier.fillMaxSize().padding(4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(
            modifier = GlanceModifier
                .cornerRadius(10.dp)
                .background(palette.badgeBg)
                .padding(horizontal = 8.dp, vertical = 3.dp)
        ) {
            Text(
                text = badge,
                style = TextStyle(
                    color = palette.accent,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold
                )
            )
        }
        Spacer(modifier = GlanceModifier.height(8.dp))
        Text(
            text = title,
            maxLines = 1,
            style = TextStyle(
                color = palette.ink,
                fontSize = if (compact) 13.sp else 15.sp,
                fontWeight = FontWeight.Bold
            )
        )
        Spacer(modifier = GlanceModifier.height(4.dp))
        Text(
            text = body,
            maxLines = if (compact) 3 else 4,
            style = TextStyle(
                color = palette.inkMuted,
                fontSize = if (compact) 11.sp else 12.sp
            )
        )
    }
}

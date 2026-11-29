package com.dooduo.app.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONObject
import java.io.File

/**
 * Shared local widget snapshot contract (WidgetSnapshotV1) stored inside
 * app-private SharedPreferences + internal cache directory.
 *
 * Security invariants:
 *  - Never stores Supabase service-role keys, session tokens, or remote signed URLs.
 *  - Cached preview bitmaps are confined strictly inside filesDir/dooduo_widget_cache.
 *  - Cleared immediately when the user logs out or disconnects from their partner.
 */
data class DooduoWidgetSnapshot(
    val status: String,
    val connectionId: String?,
    val doodleId: String?,
    val deliveryId: String?,
    val senderName: String?,
    val caption: String?,
    val backgroundTheme: String,
    val cachedImageFileName: String?,
    val deepLink: String,
    val revision: Int,
    val deliveredAt: String?,
    val isUnread: Boolean,
    val message: String?
) {
    companion object {
        const val PREFS_NAME = "dooduo_widget_prefs"
        const val KEY_SNAPSHOT_JSON = "widget_snapshot_v1"
        const val CACHE_DIR_NAME = "dooduo_widget_cache"
        const val EMPTY_COPY = "A little space waiting for a little surprise."
        const val DISCONNECTED_COPY = "Connect with your person in Dooduo to share doodles here."
        const val SIGNED_OUT_COPY = "Sign in to Dooduo to view your private space."
        const val IMAGE_MISSING_COPY = "Tap to open and view this doodle inside Dooduo."

        private val SAFE_FILENAME_REGEX = Regex("^[a-zA-Z0-9_-]{4,120}\\.(png|webp|jpg|jpeg)$")
        private val DEEP_LINK_REGEX = Regex("^dooduo://(home|doodle/[0-9a-fA-F-]{36})$")

        fun empty(): DooduoWidgetSnapshot = DooduoWidgetSnapshot(
            status = "empty",
            connectionId = null,
            doodleId = null,
            deliveryId = null,
            senderName = null,
            caption = null,
            backgroundTheme = "cream",
            cachedImageFileName = null,
            deepLink = "dooduo://home",
            revision = 0,
            deliveredAt = null,
            isUnread = false,
            message = EMPTY_COPY
        )

        fun getCacheDir(context: Context): File {
            val dir = File(context.filesDir, CACHE_DIR_NAME)
            if (!dir.exists()) {
                dir.mkdirs()
            }
            return dir
        }

        fun resolveConfinedImageFile(context: Context, fileName: String?): File? {
            if (fileName.isNullOrBlank() || !SAFE_FILENAME_REGEX.matches(fileName)) {
                return null
            }
            val cacheDir = getCacheDir(context)
            val candidate = File(cacheDir, fileName)
            val canonicalBase = cacheDir.canonicalPath
            val canonicalTarget = candidate.canonicalPath
            if (!canonicalTarget.startsWith(canonicalBase + File.separator)) {
                return null
            }
            return if (candidate.exists() && candidate.isFile) candidate else null
        }

        fun load(context: Context): DooduoWidgetSnapshot {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_SNAPSHOT_JSON, null) ?: return empty()
            return try {
                parseJson(raw)
            } catch (_: Exception) {
                DooduoWidgetSnapshot(
                    status = "error",
                    connectionId = null,
                    doodleId = null,
                    deliveryId = null,
                    senderName = null,
                    caption = null,
                    backgroundTheme = "cream",
                    cachedImageFileName = null,
                    deepLink = "dooduo://home",
                    revision = 0,
                    deliveredAt = null,
                    isUnread = false,
                    message = "Open Dooduo to refresh your latest doodle."
                )
            }
        }

        fun parseJson(raw: String): DooduoWidgetSnapshot {
            val obj = JSONObject(raw)
            val rawDeepLink = obj.optString("deepLink", "dooduo://home")
            val safeDeepLink = if (DEEP_LINK_REGEX.matches(rawDeepLink)) rawDeepLink else "dooduo://home"
            val rawFile = obj.optString("cachedImageFileName", "").takeIf { it.isNotBlank() }
            val safeFile = rawFile?.takeIf { SAFE_FILENAME_REGEX.matches(it) }

            return DooduoWidgetSnapshot(
                status = obj.optString("status", "empty"),
                connectionId = obj.optString("connectionId", "").takeIf { it.isNotBlank() },
                doodleId = obj.optString("doodleId", "").takeIf { it.isNotBlank() },
                deliveryId = obj.optString("deliveryId", "").takeIf { it.isNotBlank() },
                senderName = obj.optString("senderName", "").takeIf { it.isNotBlank() },
                caption = obj.optString("caption", "").takeIf { it.isNotBlank() },
                backgroundTheme = obj.optString("backgroundTheme", "cream"),
                cachedImageFileName = safeFile,
                deepLink = safeDeepLink,
                revision = obj.optInt("revision", 0),
                deliveredAt = obj.optString("deliveredAt", "").takeIf { it.isNotBlank() },
                isUnread = obj.optBoolean("isUnread", false),
                message = obj.optString("message", "").takeIf { it.isNotBlank() }
            )
        }

        fun saveSnapshotJson(context: Context, snapshotJson: String) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(KEY_SNAPSHOT_JSON, snapshotJson).apply()
        }

        /**
         * Copies an authorized preview PNG from Expo FileSystem into the app-private
         * widget cache and removes older cached preview files.
         */
        fun storePreviewImage(context: Context, sourcePath: String?, targetFileName: String?): Boolean {
            if (sourcePath.isNullOrBlank() || targetFileName.isNullOrBlank()) return false
            if (!SAFE_FILENAME_REGEX.matches(targetFileName)) return false

            val cleanSource = sourcePath.removePrefix("file://")
            val sourceFile = File(cleanSource)
            if (!sourceFile.exists() || !sourceFile.isFile) return false

            val cacheDir = getCacheDir(context)
            val destination = File(cacheDir, targetFileName)
            val canonicalBase = cacheDir.canonicalPath
            if (!destination.canonicalPath.startsWith(canonicalBase + File.separator)) {
                return false
            }

            // Clear stale cached previews before writing the new one
            cacheDir.listFiles()?.forEach { file ->
                if (file.name != targetFileName) {
                    file.delete()
                }
            }

            sourceFile.copyTo(destination, overwrite = true)
            return true
        }

        fun loadDownsampledBitmap(context: Context, fileName: String?, maxPx: Int = 720): Bitmap? {
            val file = resolveConfinedImageFile(context, fileName) ?: return null
            return try {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(file.absolutePath, bounds)
                var sampleSize = 1
                while (bounds.outWidth / sampleSize > maxPx || bounds.outHeight / sampleSize > maxPx) {
                    sampleSize *= 2
                }
                val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
                BitmapFactory.decodeFile(file.absolutePath, decodeOpts)
            } catch (_: Exception) {
                null
            }
        }

        /**
         * Immediately wipes cached preview files and overwrites SharedPreferences
         * with a cleared disconnected or signed-out snapshot.
         */
        fun clearCache(context: Context, reason: String) {
            val cacheDir = getCacheDir(context)
            cacheDir.listFiles()?.forEach { it.delete() }

            val safeStatus = if (reason == "disconnected") "disconnected" else "signed_out"
            val copy = if (safeStatus == "disconnected") DISCONNECTED_COPY else SIGNED_OUT_COPY
            val clearedJson = JSONObject().apply {
                put("schemaVersion", 1)
                put("status", safeStatus)
                put("backgroundTheme", "cream")
                put("deepLink", "dooduo://home")
                put("revision", load(context).revision + 1)
                put("isUnread", false)
                put("message", copy)
            }.toString()

            saveSnapshotJson(context, clearedJson)
        }
    }
}

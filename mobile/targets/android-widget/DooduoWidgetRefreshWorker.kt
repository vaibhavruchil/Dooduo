package com.dooduo.app.widget

import android.content.Context
import androidx.glance.appwidget.updateAll
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Bounded WorkManager worker that re-validates local cached widget previews and
 * asks Jetpack Glance to redraw installed Dooduo home-screen widgets while
 * respecting Android Doze / App Standby limits.
 *
 * Never stores or uses Supabase service-role credentials.
 */
class DooduoWidgetRefreshWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        return try {
            val snapshot = DooduoWidgetSnapshot.load(applicationContext)
            // Verify cached image file still exists if snapshot claims 'ready'
            if (snapshot.status == "ready" &&
                DooduoWidgetSnapshot.resolveConfinedImageFile(
                    applicationContext,
                    snapshot.cachedImageFileName
                ) == null
            ) {
                // Downgrade gracefully to image_missing instead of rendering a broken card
                val repaired = org.json.JSONObject().apply {
                    put("schemaVersion", 1)
                    put("status", "image_missing")
                    put("connectionId", snapshot.connectionId)
                    put("doodleId", snapshot.doodleId)
                    put("deliveryId", snapshot.deliveryId)
                    put("senderName", snapshot.senderName)
                    put("caption", snapshot.caption)
                    put("backgroundTheme", snapshot.backgroundTheme)
                    put("deepLink", snapshot.deepLink)
                    put("revision", snapshot.revision)
                    put("deliveredAt", snapshot.deliveredAt)
                    put("isUnread", snapshot.isUnread)
                    put("message", DooduoWidgetSnapshot.IMAGE_MISSING_COPY)
                }.toString()
                DooduoWidgetSnapshot.saveSnapshotJson(applicationContext, repaired)
            }

            DooduoWidget().updateAll(applicationContext)
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }

    companion object {
        private const val UNIQUE_PERIODIC_NAME = "dooduo_widget_periodic_refresh"
        private const val UNIQUE_IMMEDIATE_NAME = "dooduo_widget_immediate_refresh"

        fun enqueueImmediate(context: Context) {
            val request = OneTimeWorkRequestBuilder<DooduoWidgetRefreshWorker>().build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                UNIQUE_IMMEDIATE_NAME,
                ExistingWorkPolicy.REPLACE,
                request
            )
        }

        fun schedulePeriodic(context: Context) {
            val request = PeriodicWorkRequestBuilder<DooduoWidgetRefreshWorker>(
                30,
                TimeUnit.MINUTES
            ).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                UNIQUE_PERIODIC_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request
            )
        }

        fun cancelPeriodic(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(UNIQUE_PERIODIC_NAME)
        }
    }
}

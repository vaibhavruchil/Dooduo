package com.dooduo.app.widget

import android.content.Context
import android.content.Intent
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver

/**
 * BroadcastReceiver wired to AppWidgetProvider lifecycle events (install, resize,
 * periodic update) and explicit snapshot refresh broadcasts from the Dooduo app.
 */
class DooduoWidgetReceiver : GlanceAppWidgetReceiver() {

    override val glanceAppWidget: GlanceAppWidget = DooduoWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        // Schedule bounded periodic WorkManager redraw check when first widget is added
        DooduoWidgetRefreshWorker.schedulePeriodic(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        // Cancel background worker cleanly when user removes the last widget instance
        DooduoWidgetRefreshWorker.cancelPeriodic(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_REFRESH_DOODUO_WIDGET) {
            DooduoWidgetRefreshWorker.enqueueImmediate(context)
        }
    }

    companion object {
        const val ACTION_REFRESH_DOODUO_WIDGET = "com.dooduo.app.action.REFRESH_WIDGET"
    }
}

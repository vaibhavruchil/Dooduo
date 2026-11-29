package com.dooduo.app.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

/**
 * React Native native bridge allowing the Expo app to write authorized widget
 * snapshots and local cached preview files, purge caches on logout/disconnect,
 * and trigger Android Glance/AppWidgetManager refreshes.
 */
class DooduoWidgetBridgeModule(
    private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "DooduoWidgetBridge"

    @ReactMethod
    fun setWidgetSnapshot(
        snapshotJson: String,
        localImagePath: String?,
        targetFileName: String?,
        promise: Promise
    ) {
        try {
            if (!localImagePath.isNullOrBlank() && !targetFileName.isNullOrBlank()) {
                DooduoWidgetSnapshot.storePreviewImage(
                    reactContext,
                    localImagePath,
                    targetFileName
                )
            }
            DooduoWidgetSnapshot.saveSnapshotJson(reactContext, snapshotJson)
            triggerAndroidWidgetRefresh()
            promise.resolve(true)
        } catch (err: Exception) {
            promise.reject("WIDGET_SNAPSHOT_ERROR", err.message, err)
        }
    }

    @ReactMethod
    fun clearWidgetCache(reason: String, promise: Promise) {
        try {
            DooduoWidgetSnapshot.clearCache(reactContext, reason)
            triggerAndroidWidgetRefresh()
            promise.resolve(true)
        } catch (err: Exception) {
            promise.reject("WIDGET_CLEAR_ERROR", err.message, err)
        }
    }

    @ReactMethod
    fun reloadWidgets(promise: Promise) {
        try {
            triggerAndroidWidgetRefresh()
            promise.resolve(true)
        } catch (err: Exception) {
            promise.reject("WIDGET_RELOAD_ERROR", err.message, err)
        }
    }

    @ReactMethod
    fun getInstalledWidgetCount(promise: Promise) {
        try {
            val manager = AppWidgetManager.getInstance(reactContext)
            val component = ComponentName(reactContext, DooduoWidgetReceiver::class.java)
            val ids = manager.getAppWidgetIds(component)
            promise.resolve(ids.size)
        } catch (err: Exception) {
            promise.resolve(0)
        }
    }

    private fun triggerAndroidWidgetRefresh() {
        DooduoWidgetRefreshWorker.enqueueImmediate(reactContext)
        val refreshIntent = Intent(reactContext, DooduoWidgetReceiver::class.java).apply {
            action = DooduoWidgetReceiver.ACTION_REFRESH_DOODUO_WIDGET
        }
        reactContext.sendBroadcast(refreshIntent)
    }
}

class DooduoWidgetBridgePackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(DooduoWidgetBridgeModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}

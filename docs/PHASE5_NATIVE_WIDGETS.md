# Dooduo Phase 5 — Native Home-Screen Widgets Setup & Verification Guide

This document covers deploying, building, and verifying Dooduo's native Android (Jetpack Glance) and iOS (WidgetKit + App Group `group.com.dooduo.shared`) home-screen widgets.

> **Important:** Expo Go does **not** support native home-screen widget extensions or custom native modules. Always use **Expo Development Builds** (`expo prebuild` + `expo run:android` / `expo run:ios`) or **EAS Build** (`eas build --profile development`).

---

## 1. Backend Deployment (Supabase)

1. Push Migration `006` after Migrations `001`–`005`:
   ```bash
   supabase db push
   ```
   Migration `20261129000006_phase5_widgets.sql` adds:
   - `latest_delivery_id`, `delivered_at`, and `background_theme` columns to `public.widget_state`
   - `trg_widget_state_monotonic` trigger blocking stale/out-of-order overwrites
   - `supabase_realtime` publication for `public.widget_state`
   - Updated `disconnect_active_connection()` that clears unauthorized `widget_state` pointers without deleting doodle history
   - `get_latest_widget_state()` and `get_authorized_doodle_for_deep_link(p_doodle_id)` `SECURITY DEFINER` RPCs (granted only to `authenticated`)

2. Redeploy the push Edge Function so FCM/APNs payloads include `widget_refresh` and `widget_revision`:
   ```bash
   supabase functions deploy send-doodle-push
   ```

---

## 2. Android Setup (Jetpack Glance + WorkManager + Expo Prebuild)

1. From `/mobile/`, generate native projects using the Expo config plugin `./plugins/withDooduoWidgets`:
   ```bash
   cd mobile
   npx expo prebuild --platform android
   ```
2. Verify the plugin injected:
   - `androidx.glance:glance-appwidget:1.1.0` & `androidx.work:work-runtime-ktx:2.9.1` in `android/app/build.gradle`
   - `DooduoWidgetReceiver` + `@xml/dooduo_widget_info` in `android/app/src/main/AndroidManifest.xml`
   - `DooduoWidgetBridgePackage()` in `MainApplication.kt`
   - Kotlin files in `android/app/src/main/java/com/dooduo/app/widget/`
3. Build and install on a physical Android device or Android Emulator:
   ```bash
   npx expo run:android
   # or via EAS:
   eas build --profile development --platform android
   ```

---

## 3. iOS Setup (WidgetKit + App Group `group.com.dooduo.shared`)

1. In **Apple Developer Portal -> Certificates, Identifiers & Profiles**:
   - Create App Group identifier: `group.com.dooduo.shared`
   - Enable App Group `group.com.dooduo.shared` on the main App ID (`com.dooduo.app` / `com.dooduo.app.dev`)
   - Create Widget Extension App ID (`com.dooduo.app.DooduoWidgetExtension` / `com.dooduo.app.dev.DooduoWidgetExtension`) and enable `group.com.dooduo.shared`
2. Run Expo prebuild for iOS:
   ```bash
   cd mobile
   npx expo prebuild --platform ios
   ```
   The plugin copies `DooduoWidgetBridge.swift` / `DooduoWidgetBridge.m` into the main iOS target, sets `com.apple.security.application-groups = ["group.com.dooduo.shared"]`, and stages WidgetKit SwiftUI sources in `ios/DooduoWidgetExtension/`.
3. In Xcode (`open ios/Dooduo.xcworkspace`):
   - Add a **Widget Extension** target named `DooduoWidgetExtension` (iOS 17+ / SwiftUI) and link the staged files in `ios/DooduoWidgetExtension/` (`DooduoWidgetData.swift`, `DooduoTimelineProvider.swift`, `DooduoWidgetViews.swift`, `DooduoWidget.swift`, `DooduoWidgetExtension.entitlements`, `Info.plist`).
   - Confirm both the main app target and `DooduoWidgetExtension` target share the exact App Group capability `group.com.dooduo.shared` and signing team.
   - Add `DooduoWidgetBridge.swift` & `DooduoWidgetBridge.m` to the main app target's Compile Sources.
4. Build and install on a physical iPhone (required for APNs + real WidgetKit timelines):
   ```bash
   npx expo run:ios --device
   # or via EAS:
   eas build --profile development --platform ios
   ```

---

## 4. Physical-Device Verification Checklist (Android & iOS Independently)

Run every check on both a physical Android device and a physical iOS device:

1. **Initial install & empty state**: Add Small, Medium, and Large Dooduo widgets before any doodle arrives -> confirm `"A little space waiting for a little surprise."`.
2. **Latest received doodle**: User A sends Doodle 1 -> confirm User B receives push notification and User B's widget displays Doodle 1 (and User A's widget does NOT show User A's own sent doodle).
3. **Multiple incoming doodles & history**: User A sends Doodle 2 -> User B's widget advances to Doodle 2 while Doodle 1 remains openable inside Home -> Received history.
4. **Widget resizing**: Resize Android widget across 2×2 / 4×2 / 4×4 and place Small / Medium / Large on iOS -> verify clean typography and zero clipping.
5. **Deep-link states**: Tap widget when app is (a) foregrounded, (b) backgrounded, (c) force-closed -> confirm `dooduo://doodle/{id}` opens the reveal view and allows **Reply with a doodle**.
6. **Private & invalid deep links**: Invoke `dooduo://doodle/<private-id>` and `dooduo://doodle/<deleted-id>` -> confirm access is denied cleanly without exposing private artwork.
7. **Missing preview & expired signed URL**: Delete cached preview file or wait >5 minutes for signed URL expiry -> reopen app -> verify clean fallback card and automatic recovery.
8. **Logout & disconnect cleanup**: Disconnect pair or log out -> verify cached preview PNG is deleted immediately and widget switches to `Not connected` / `Sign in to Dooduo`.
9. **Light & Dark appearance**: Toggle system Light/Dark mode -> confirm pastel light and plum dark palettes remain high-contrast and legible.

---

## 5. OS Refresh Budget Expectations

Neither Android nor iOS guarantees instantaneous home-screen widget redraws when an app is backgrounded or terminated:
- **Push notifications** (`send-doodle-push`) remain the immediate delivery channel.
- **Native widgets** refresh immediately when the app syncs in foreground, on Realtime updates, on OS-permitted background push wakes, and on bounded WorkManager (Android, 30-min periodic) / WidgetKit (`.after(30m)`) schedules.

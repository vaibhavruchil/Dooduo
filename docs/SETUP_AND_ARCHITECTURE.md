# Dooduo — Architecture & Local Native Setup Guide

## 1. Environment Feasibility (Honest Assessment)

Google AI Studio runs inside a headless Linux container with Node.js + Vite + React. It **cannot** compile or run:
- Apple Xcode / Swift / WidgetKit iOS extensions (requires macOS + Xcode 16+)
- Android Gradle / Kotlin / Jetpack Glance native builds or emulators (requires Android SDK + JDK 17+)
- Expo Development Builds (`expo-dev-client` with `@shopify/react-native-skia`)

Accordingly, this repository separates:
1. **`/supabase/migrations/`** — Production PostgreSQL schema & Row Level Security policies (apply via Supabase CLI).
2. **`/mobile/`** — Native React Native Expo workspace (`expo-router`, Skia, Reanimated, SQLite, EAS dev builds, Android Glance & iOS WidgetKit targets).
3. **`/src/shared/`** — Platform-agnostic TypeScript design tokens, database types, Supabase client factory, and unit-tested domain rules shared by both `/mobile/` and `/src/`.
4. **`/src/`** — An interactive **Phase 1 Foundation Workbench** in AI Studio to inspect the Dooduo design system, Light/Dark themes, reduced-motion behavior, 5-tab navigation shell, loading/empty/offline/error states, and schema/RLS blueprint without faking native mobile capabilities.

## 2. Local IDE Workflow (VS Code + Expo Dev Builds)

### Prerequisites
- Node.js 20+ and npm/pnpm
- VS Code + TypeScript extension
- Supabase CLI (`npm install -g supabase`)
- EAS CLI (`npm install -g eas-cli`)
- **iOS**: macOS + Xcode 16+ + CocoaPods
- **Android**: Android Studio + Android SDK 35 + JDK 17

### Step 1: Supabase Local / Cloud Setup
```bash
supabase init
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

### Step 2: Configure Environment Variables
Copy `.env.example` to `mobile/.env` and `.env.local` (for the web preview). Never place `SUPABASE_SERVICE_ROLE_KEY`, FCM service accounts, or APNs `.p8` keys into any `EXPO_PUBLIC_*` or `VITE_*` variable.

### Step 3: Run Native Expo Development Builds (Not Expo Go)
Because Dooduo relies on `@shopify/react-native-skia`, `expo-sqlite`, push notifications, and native home-screen widgets, always use **Expo Development Builds**:
```bash
cd mobile
npm install
npx expo prebuild
npx expo run:ios      # Requires macOS + Xcode
npx expo run:android  # Requires Android Studio SDK
```
Or build in the cloud with EAS:
```bash
eas build --profile development --platform ios
eas build --profile development --platform android
```

## 3. Native Widget Architecture (Phase 5 Target)
- **Android (`mobile/native-widgets/android/`)**: Jetpack Glance `GlanceAppWidget` + `GlanceAppWidgetReceiver`, backed by `WorkManager` periodic refresh + silent FCM data-push trigger + local cached bitmap file in app-private storage. Tap deep-links to `dooduo://doodle/{doodle_id}`.
- **iOS (`mobile/native-widgets/ios/`)**: SwiftUI `WidgetKit` `TimelineProvider` sharing an App Group container (`group.com.dooduo.shared`) with the main React Native app. Main app writes latest doodle metadata + preview PNG to the App Group container and calls `WidgetCenter.shared.reloadTimelines(ofKind: "DooduoLatestDoodle")`. OS budget rules apply; fallback gracefully displays cached preview or gentle empty state.

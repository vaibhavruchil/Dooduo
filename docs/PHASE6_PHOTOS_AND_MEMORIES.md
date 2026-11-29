# Dooduo — Phase 6: Photos & Shared Memories Deployment & Verification Guide

## 1. Architecture Summary

Phase 6 extends the Dooduo two-person space without modifying or overwriting Phases 1–5 (Foundation, Auth/Pairing, Native Skia Doodle Studio, Delivery/Push/Reveal, and Native Android/iOS Home-Screen Widgets).

### Implemented Modules
- **Database Migration**: `/supabase/migrations/20261129000007_phase6_shared_memories.sql`
  - Extends `public.media` with 30-day trash columns (`deleted_at`, `deleted_by`, `purge_after`).
  - Adds `public.memory_media` (multi-photo memories), `public.album_items` (many-to-many album linking with zero file duplication), `public.important_dates` (timezone-safe `YYYY-MM-DD` dates), and `public.storage_cleanup_queue` (service-role-only deletion ledger).
  - Hardens private `media` Storage bucket RLS and removes direct client `DELETE` on `public.media` so clients cannot bypass the 30-day trash window.
  - Adds 17 atomic `SECURITY DEFINER` RPCs including `register_uploaded_media`, `create_shared_memory`, `get_memory_timeline`, `toggle_memory_reaction`, shared album RPCs, `create_important_date`, `soft_delete_memory`, `restore_memory_from_trash`, `get_trash_items`, and service-role-only `purge_expired_trash_batch`.
- **Scheduled Trash Cleanup Edge Function**: `/supabase/functions/cleanup-expired-trash/index.ts`
  - Verifies constant-time `Authorization: Bearer <CRON_CLEANUP_SECRET>`.
  - Invokes `purge_expired_trash_batch(100)` via `SUPABASE_SERVICE_ROLE_KEY`.
  - Removes **only** unreferenced expired Storage paths from `storage_cleanup_queue`.
- **Shared Domain Logic & Unit Tests**:
  - `/src/shared/memories/types.ts`
  - `/src/shared/memories/memoriesEngine.ts`
  - `/src/shared/memories/memoriesEngine.test.ts`
- **Native Expo Mobile App**:
  - `/mobile/app.config.ts` & `/mobile/package.json` (`expo-image-picker`, `expo-image-manipulator`, iOS & Android photo/camera permissions).
  - `/mobile/src/storage/memorySqliteStore.ts` (SQLite offline upload queue & timeline cache; cleared immediately on logout/disconnect in `/mobile/src/providers/AuthProvider.tsx`).
  - `/mobile/src/lib/memoriesService.ts` (compression, thumbnail generation, idempotent upload + retry, short-lived 5-minute signed URL cache, Realtime subscriptions).
  - `/mobile/app/(tabs)/memories.tsx` (Timeline, Albums, Important Dates, 30-Day Recoverable Trash).
- **Web Workbench Design Preview**:
  - `/src/components/phase6/SharedMemoriesPreview.tsx` (explicit local design preview when live Supabase env vars are absent).

---

## 2. Missing Environment Variables & Deployment Steps

Live Supabase credentials were not configured in `.env.local` or `mobile/.env` during local verification. To connect and verify Phase 6 against your real Supabase project:

1. **Create `.env.local` (Web workbench)** — copy from `.env.example`:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_APP_ENV=development`
2. **Create `mobile/.env` (Expo native development build)** — copy public keys only:
   - `EXPO_PUBLIC_SUPABASE_URL`
   - `EXPO_PUBLIC_SUPABASE_ANON_KEY`
   - `EXPO_PUBLIC_APP_ENV=development`
   - `EXPO_PUBLIC_APP_SCHEME=dooduo`
   - `EXPO_PUBLIC_IOS_APP_GROUP=group.com.dooduo.shared`
   - `EXPO_PUBLIC_EAS_PROJECT_ID`
   - *(Never put `SUPABASE_SERVICE_ROLE_KEY`, `CRON_CLEANUP_SECRET`, `FCM_SERVICE_ACCOUNT_JSON`, or `APNS_PRIVATE_KEY_P8` in `.env.local` or `mobile/.env`.)*
3. **Apply SQL Migrations 001–007**:
   ```bash
   supabase db push
   ```
4. **Configure Edge Function Secrets & Deploy `cleanup-expired-trash`**:
   ```bash
   supabase secrets set CRON_CLEANUP_SECRET="<strong-random-secret>"
   supabase functions deploy cleanup-expired-trash
   ```
   Schedule a daily HTTPS `POST` cron job (Supabase Scheduled Functions or `pg_cron` + `pg_net`) targeting `/functions/v1/cleanup-expired-trash` with header `Authorization: Bearer <CRON_CLEANUP_SECRET>`.
5. **Rebuild Expo Development Build** (required for `expo-image-picker` and `expo-image-manipulator` native permissions):
   ```bash
   cd mobile
   npm install
   npx expo prebuild
   eas build --profile development --platform ios
   eas build --profile development --platform android
   ```

---

## 3. Verification Boundary (Honest Separation)

- **Verified Locally**:
  - TypeScript compilation (`compile_applet`) and lint (`lint_applet`).
  - Full automated unit test suite across Phases 1–6 (`domainRules`, `phase2`, `drawingEngine`, `deliveryEngine`, `widgetEngine`, `memoriesEngine`).
  - Interactive browser verification of the Phase 6 web design preview (Timeline, Upload Retry, Albums safe delete, Important Dates, 30-Day Trash restore, mobile responsive layout).
  - Secret-exposure scan confirming zero service-role or push/cron secrets appear in `/src` or `/mobile`.
- **Requires Live Supabase & Real iOS/Android Devices**:
  - Live PostgreSQL execution of Migration 007 RLS & RPCs with two real paired accounts.
  - Real private `media` bucket signed URL expiration and Storage cleanup via `cleanup-expired-trash`.
  - Physical device camera/photo-library permissions and `expo-image-manipulator` compression on iOS & Android.

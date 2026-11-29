# Dooduo — Phase 4: Doodle Delivery, Push Notifications & Reveal Experience

## 1. End-to-End Delivery Architecture
1. **Sender Initiates Send**:
   - Client builds a compact `DrawingDocumentV1` payload with an idempotent UUID `client_operation_id`.
   - Calls `public.send_shared_doodle(...)` — **never** passes a `recipient_id`.
2. **Atomic PostgreSQL Transaction (`Migration 005`)**:
   - Verifies `auth.uid()`, locks the `canvas_sessions` row (`FOR UPDATE`), rejects `'private'` visibility, and verifies `connections.status = 'active'` + active membership.
   - Resolves the exact partner (`user_id <> auth.uid()`) on the backend and blocks self-delivery.
   - Deduplicates retries via `UNIQUE (sender_id, client_operation_id)` in `doodle_deliveries`.
   - Persists immutable `doodles` row (full history preserved), creates `doodle_deliveries` (`status = 'delivered'` meaning backend inbox availability), logs `delivery_attempts`, updates `widget_state` latest-doodle pointer (`revision + 1`), and inserts a deduplicated `notifications` row with default privacy-safe copy (`"You received a little surprise on Dooduo."`).
3. **Secure Push Dispatch (`supabase/functions/send-doodle-push/index.ts`)**:
   - Authenticates caller JWT (`userClient.auth.getUser()`) and verifies `delivery.sender_id === user.id`.
   - Loads recipient's `profiles` (`push_notifications_enabled`, `quiet_hours_start`, `quiet_hours_end`, `timezone`, `lock_screen_preview_enabled`) and active `device_tokens`.
   - Evaluates quiet hours in the recipient's IANA timezone and deduplicates per device via `notification_dispatch.dedupe_key`.
   - Dispatches directly to **FCM HTTP v1** (RS256 OAuth2 JWT) for Android and **APNs HTTP/2** (ES256 `.p8` JWT) for iOS using secrets stored strictly in Supabase Edge Function secrets.
   - Automatically deactivates invalid/expired push tokens (`UNREGISTERED`, `BadDeviceToken`, `Unregistered`).
4. **Recipient Realtime Sync & Catch-Up**:
   - Subscribes to `postgres_changes` on `public.doodle_deliveries` filtered by `recipient_id=eq.{uid}` AND runs a full `get_recipient_inbox` PostgreSQL catch-up query on subscribe/reconnect and pull-to-refresh so missed events are always recovered.
5. **Delightful Reveal & Viewed State**:
   - Native Reanimated `DoodleRevealModal` animates a warm folded envelope with wax heart seal (respecting OS & profile `reduced_motion`).
   - Opening the surprise calls idempotent `mark_doodle_viewed(p_delivery_id)` (`Delivered -> Viewed`), preserving the initial `viewed_at` across repeat opens and offering a 1-tap **Reply with a doodle** action.

## 2. External Configuration & Deployment Steps
1. Apply SQL migrations `001` through `005` (`20261129000005_phase4_delivery_notifications.sql`) to your Supabase project.
2. Deploy the Edge Function:
   ```bash
   supabase functions deploy send-doodle-push
   ```
3. Configure server-only secrets in Supabase Edge Functions (**never** in `mobile/.env` or `.env.local`):
   ```bash
   supabase secrets set \
     FCM_SERVICE_ACCOUNT_JSON='{"type":"service_account",...}' \
     APNS_KEY_ID='YOUR_10_CHAR_KEY_ID' \
     APNS_TEAM_ID='YOUR_APPLE_TEAM_ID' \
     APNS_BUNDLE_ID='com.dooduo.app' \
     APNS_PRIVATE_KEY_P8='-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----' \
     APNS_USE_SANDBOX='true'
   ```
4. For Android EAS builds, upload your Firebase `google-services.json` via Expo EAS credentials. For iOS EAS builds, enable Push Notifications capability & register the APNs `.p8` key in Apple Developer Portal.

## 3. Live Two-Account & Native Device QA Checklist
- [ ] User A sends shared doodle -> User B receives Realtime inbox update + OS lock-screen push `"You received a little surprise on Dooduo."`.
- [ ] User B taps push notification -> deep-links directly into the unopened `DoodleRevealModal`.
- [ ] User B opens doodle -> smooth Reanimated envelope reveal -> status becomes `Viewed` -> repeat open stays idempotent.
- [ ] User B taps **Reply with a doodle** -> sends reply -> User A's latest doodle updates while older doodles remain in history.
- [ ] User A attempts to send a Private draft or disconnects -> backend RPC rejects cleanly without data loss.
- [ ] Toggle `Reduce motion` -> reveal switches cleanly to instant zero-bounce transition.

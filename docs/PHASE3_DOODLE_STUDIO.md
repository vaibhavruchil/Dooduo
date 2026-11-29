# Dooduo — Phase 3: Native Doodle Studio Architecture

## 1. Platform Boundary & Honesty
- **Production Native Engine (`/mobile/`)**: Built with React Native, Expo Development Builds (`expo-dev-client`), `@shopify/react-native-skia`, `react-native-reanimated`, `react-native-gesture-handler`, `expo-sqlite`, `expo-file-system`, and `expo-crypto`.
- **Web Workbench Prototype (`/src/components/phase3/DoodleStudioPrototype.tsx`)**: Interactive browser preview used strictly for UI ergonomics, layout inspection, and shared engine validation. It is **not** a substitute for native Skia execution on Android/iOS.

## 2. Hybrid Drawing Data Architecture
Dooduo avoids storing drawings only as flattened screenshots and avoids storing one SQL row per touch point:
1. **Active & Shared Drafts (`canvas_sessions` + `canvas_strokes`)**:
   - Each completed stroke is simplified via Ramer-Douglas-Peucker (`simplifyStrokePoints`) on normalized `[0..1]` coordinates (4-decimal quantization) and stored as **one append-only row** in `canvas_strokes`.
   - `append_canvas_strokes` locks the parent `canvas_sessions` row with `FOR UPDATE`, validates tool/color/thickness/opacity/point bounds on PostgreSQL, deduplicates via `UNIQUE (canvas_session_id, client_operation_id)`, and assigns a monotonic `sequence_number`.
   - Simultaneous edits from User A and User B never overwrite each other.
   - `set_stroke_undone` enforces `author_id = auth.uid()` so Undo/Redo on a Shared Canvas only toggles the caller's own strokes.
2. **Completed Doodles & Previews (`doodles` + `doodle_assets`)**:
   - `save_completed_doodle_from_canvas` snapshots the structured vector payload (`DrawingDocumentV1` compact tuple format) into immutable `doodles.vector_payload` and explicitly blocks `p_send_to_partner = true` on `private` canvases.
   - Native Skia `makeImageSnapshot()` exports flattened PNG/WebP previews for `doodle_assets` (private `doodles` Storage bucket) for Phase 4 delivery and Phase 5 home-screen widgets.

## 3. Smooth Drawing Performance
- **Native (`/mobile/src/components/SkiaDoodleCanvas.tsx`)**: Uses `Gesture.Pan()` + Reanimated `useSharedValue` (`activePathSvg`, `activeStrokeWidth`) + `useDerivedValue` so active stroke rendering updates Skia directly without triggering React component tree rerenders on every pointer move.
- **Eraser Isolation**: Committed and live strokes render inside `<Group layer>` over the paper/grid background so `blendMode="clear"` erases strokes cleanly without erasing white, cream, pastel, or grid backgrounds.
- **Stylus Support**: Captures touch/stylus `force` (`pressure` in `[0..1]`) when reported by the device to modulate stroke width smoothly.

## 4. Offline-First Drafts (`expo-sqlite`)
- `/mobile/src/storage/draftSqliteStore.ts` stores serialized `DrawingDocumentV1` drafts in `local_doodle_drafts` and pending idempotent operations in `offline_sync_queue`.
- Draft sync statuses (`local_only`, `queued_offline`, `sync_error`, `synced`) are surfaced honestly and **never** claim delivery to a partner before server confirmation.

## 5. Applying Migration 004
Run migrations in chronological order against your Supabase project:
1. `supabase/migrations/20261129000001_initial_schema.sql`
2. `supabase/migrations/20261129000002_rls_policies.sql`
3. `supabase/migrations/20261129000003_phase2_auth_pairing_rpcs.sql`
4. `supabase/migrations/20261129000004_phase3_doodle_studio.sql`

## 6. Native Device QA Checklist (Android & iOS)
Because this Linux container cannot boot Android emulators or iOS simulators, verify on real devices via `eas build --profile development`:
- [ ] 60/120fps Skia stroke latency across Pen, Pencil, Marker, and Eraser on iOS Metal and Android Vulkan/OpenGL.
- [ ] Apple Pencil / Android Stylus pressure sensitivity and palm rejection.
- [ ] Offline airplane-mode draft creation, app restart recovery from `expo-sqlite`, and idempotent reconnect replay.
- [ ] Live two-device Shared Canvas concurrent drawing + author-scoped Undo/Redo against Supabase.
- [ ] `makeImageSnapshot()` PNG/WebP export upload to private `doodles` Storage bucket and signed URL verification.

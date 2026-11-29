export interface SchemaEntitySpec {
  name: string;
  group: 'Identity & Pairing' | 'Doodle Studio' | 'Memories & Media' | 'Together & Streaks' | 'Delivery & Widgets';
  summary: string;
  keyColumns: string[];
  constraints: string[];
  rlsRule: string;
}

export const SCHEMA_ENTITIES: readonly SchemaEntitySpec[] = [
  {
    name: 'profiles',
    group: 'Identity & Pairing',
    summary: '1:1 extension of auth.users holding display name, avatar path, timezone, theme, reduced-motion, and quiet hours.',
    keyColumns: ['id (uuid PK -> auth.users)', 'display_name', 'timezone', 'theme_preference', 'lock_screen_preview_enabled'],
    constraints: ['display_name length 1..60', 'theme_preference in (light, dark, system)'],
    rlsRule: 'SELECT own profile or active partner via shares_active_connection_with(id); INSERT/UPDATE own profile only.',
  },
  {
    name: 'connections',
    group: 'Identity & Pairing',
    summary: 'Private two-person space with consistent connection timezone and clean disconnect metadata.',
    keyColumns: ['id (uuid PK)', 'status (pending|active|disconnected)', 'connection_timezone', 'paired_at', 'disconnected_by'],
    constraints: ['Strict two-member ceiling enforced via connection_members trigger'],
    rlsRule: 'SELECT/UPDATE restricted to active members via is_active_connection_member(id).',
  },
  {
    name: 'connection_members',
    group: 'Identity & Pairing',
    summary: 'Join table enforcing exactly two members per connection and at most one active connection per user.',
    keyColumns: ['id (uuid PK)', 'connection_id (FK)', 'user_id (FK)', 'role (initiator|partner)', 'is_active'],
    constraints: ['Partial unique index (user_id) WHERE is_active = true', 'BEFORE INSERT/UPDATE trigger blocks >2 active members'],
    rlsRule: 'SELECT limited to active members of the same connection; mutations executed via verified backend RPC.',
  },
  {
    name: 'invitations',
    group: 'Identity & Pairing',
    summary: 'One-time pairing codes and unique deep-link tokens with explicit expiration, revocation, and single-pending-per-inviter index.',
    keyColumns: ['id (uuid PK)', 'pairing_code (unique)', 'invite_token (uuid unique)', 'status', 'expires_at'],
    constraints: ['pairing_code matches ^[A-Z0-9]{6,12}$', 'inviter_id <> invitee_id', 'Partial unique index prevents duplicate pending invites per user'],
    rlsRule: 'Inviter/invitee SELECT only; creation, preview, accept, reject, and revoke execute via FOR UPDATE SECURITY DEFINER RPCs.',
  },
  {
    name: 'pairing_rate_limits',
    group: 'Identity & Pairing',
    summary: 'Server-side sliding-window throttle protecting pairing code generation (5/15m) and lookup/acceptance (10/15m).',
    keyColumns: ['id (uuid PK)', 'user_id (FK -> auth.users)', 'action', 'attempted_at'],
    constraints: ['action in (create_invite, lookup_invite, respond_invite)', 'Indexed on (user_id, action, attempted_at desc)'],
    rlsRule: 'RLS enabled with ZERO direct client policies; accessed exclusively inside SECURITY DEFINER pairing RPCs.',
  },
  {
    name: 'canvas_sessions',
    group: 'Doodle Studio',
    summary: 'Persistent shared and private drawing canvases with optimistic concurrency version counter.',
    keyColumns: ['id (uuid PK)', 'connection_id (nullable)', 'owner_id', 'visibility (shared|private)', 'background_style (jsonb)', 'version'],
    constraints: ['shared visibility requires non-null connection_id'],
    rlsRule: 'Private canvases strictly owner_id = auth.uid(); shared canvases limited to active connection members.',
  },
  {
    name: 'canvas_strokes',
    group: 'Doodle Studio',
    summary: 'Append-only stroke log (1 row per stroke, RDP-simplified) supporting smooth Skia replay, author-scoped undo/redo, and safe simultaneous edits.',
    keyColumns: ['id (uuid PK)', 'canvas_session_id (FK)', 'author_id', 'client_operation_id', 'sequence_number', 'stroke_data (jsonb)', 'is_undone'],
    constraints: ['UNIQUE (canvas_session_id, client_operation_id) for idempotent offline sync', 'Written via FOR UPDATE SECURITY DEFINER RPC append_canvas_strokes'],
    rlsRule: 'Inherits strict private/shared check through parent canvas_sessions row; UPDATE restricted to author_id = auth.uid().',
  },
  {
    name: 'doodles',
    group: 'Doodle Studio',
    summary: 'Immutable archive of every sent and saved doodle — never overwritten when new doodles arrive.',
    keyColumns: ['id (uuid PK)', 'creator_id', 'recipient_id', 'visibility', 'delivery_status', 'sent_at', 'viewed_at', 'reply_to_doodle_id'],
    constraints: ['UNIQUE (creator_id, client_operation_id)', 'Tracks pending -> delivered -> viewed states'],
    rlsRule: 'Private doodles creator-only; shared doodles readable by active connection members.',
  },
  {
    name: 'doodle_assets',
    group: 'Doodle Studio',
    summary: 'Rendered full, thumbnail, and widget_preview assets stored in the private doodles bucket.',
    keyColumns: ['id (uuid PK)', 'doodle_id (FK)', 'variant', 'storage_path', 'mime_type', 'byte_size'],
    constraints: ['UNIQUE (doodle_id, variant)', 'Max 15 MB, image/png|webp|jpeg only'],
    rlsRule: 'SELECT/INSERT verified against parent doodle ownership and connection membership.',
  },
  {
    name: 'media',
    group: 'Memories & Media',
    summary: 'Compressed shared photos with thumbnails, idempotent client_operation_id, and 30-day server-enforced recoverable trash.',
    keyColumns: ['id (uuid PK)', 'connection_id', 'uploader_id', 'storage_path', 'thumbnail_path', 'deleted_at', 'deleted_by', 'purge_after'],
    constraints: ['UNIQUE (uploader_id, client_operation_id)', 'Private media bucket with short-lived signed URLs', 'Trash columns must all be null or all set'],
    rlsRule: 'Active connection members SELECT/INSERT/UPDATE; direct DELETE disabled so 30-day trash cannot be bypassed.',
  },
  {
    name: 'memories & memory_media',
    group: 'Memories & Media',
    summary: 'Chronological multi-photo & shared-doodle timeline with captions, personal notes, reactions, and 30-day recoverable trash.',
    keyColumns: ['id (uuid PK)', 'connection_id', 'memory_type', 'memory_date (date)', 'deleted_at', 'deleted_by', 'purge_after'],
    constraints: ['Private doodles blocked by create_shared_memory RPC', 'memory_media links multiple photos without file duplication'],
    rlsRule: 'Active connection members manage via SECURITY DEFINER RPCs; permanent purge restricted strictly to service_role.',
  },
  {
    name: 'albums & album_items',
    group: 'Memories & Media',
    summary: 'Shared collections linking existing photos and memories across albums with zero Storage duplication.',
    keyColumns: ['album_id (FK)', 'connection_id', 'media_id (nullable)', 'memory_id (nullable)', 'cover_media_id'],
    constraints: ['Partial unique indexes prevent duplicate album links', 'Deleting album detaches links and preserves original photos & memories'],
    rlsRule: 'Authorized strictly for active members of connection_id.',
  },
  {
    name: 'important_dates & storage_cleanup_queue',
    group: 'Memories & Media',
    summary: 'Timezone-safe YYYY-MM-DD shared milestones plus server-only cleanup ledger for unreferenced expired Storage files.',
    keyColumns: ['event_date (date)', 'category', 'is_recurring_yearly', 'bucket_id', 'storage_path', 'processed_at'],
    constraints: ['category in (first_meeting, birthday, anniversary, first_trip, special_moment)', 'Zero client RLS policies on storage_cleanup_queue'],
    rlsRule: 'important_dates scoped to active connection members; storage_cleanup_queue is service_role only.',
  },
  {
    name: 'reactions',
    group: 'Memories & Media',
    summary: 'Lightweight emotional reactions attached to doodles, memories, or prompt responses.',
    keyColumns: ['id (uuid PK)', 'connection_id', 'user_id', 'target_type', 'target_id', 'symbol'],
    constraints: ['UNIQUE (user_id, target_type, target_id, symbol)'],
    rlsRule: 'Connection members SELECT/INSERT own; DELETE own reactions only.',
  },
  {
    name: 'activities',
    group: 'Together & Streaks',
    summary: 'Immutable log of qualifying daily interactions (app opens excluded) bucketed in connection timezone.',
    keyColumns: ['id (uuid PK)', 'connection_id', 'actor_id', 'activity_type', 'local_activity_date'],
    constraints: ['Only qualifying activity_type enum values accepted'],
    rlsRule: 'Connection members SELECT only; writes performed by backend triggers/Edge Functions.',
  },
  {
    name: 'streaks',
    group: 'Together & Streaks',
    summary: 'Backend-computed shared streak where both members must qualify on the same connection-local day.',
    keyColumns: ['connection_id (PK)', 'current_streak', 'longest_streak', 'last_qualified_date'],
    constraints: ['Non-negative counters; DST-safe date arithmetic on server'],
    rlsRule: 'Connection members SELECT only; server-authoritative updates.',
  },
  {
    name: 'daily_prompts & prompt_responses',
    group: 'Together & Streaks',
    summary: 'Daily drawing prompts, this-or-that questions, and guess-the-drawing challenges.',
    keyColumns: ['prompt_date (unique)', 'category', 'prompt_text', 'responder_id', 'doodle_id'],
    constraints: ['One response per member per prompt per connection'],
    rlsRule: 'Prompts readable by authenticated users; responses isolated to connection_id.',
  },
  {
    name: 'notifications',
    group: 'Delivery & Widgets',
    summary: 'Push delivery audit log with deduplication keys, retry tracking, and redacted lock-screen copy.',
    keyColumns: ['id (uuid PK)', 'recipient_id', 'dedupe_key (unique)', 'deep_link', 'body_redacted', 'delivery_status'],
    constraints: ['dedupe_key UNIQUE prevents duplicate pushes', 'Lock-screen body redacted by default'],
    rlsRule: 'Recipient SELECT & mark-read UPDATE only.',
  },
  {
    name: 'widget_state',
    group: 'Delivery & Widgets',
    summary: 'Per-recipient pointer to the latest received doodle for Android Jetpack Glance & iOS WidgetKit (group.com.dooduo.shared), with monotonic out-of-order guard and Realtime publication.',
    keyColumns: ['connection_id', 'recipient_id', 'latest_doodle_id', 'latest_delivery_id', 'preview_storage_path', 'background_theme', 'delivered_at', 'deep_link', 'revision'],
    constraints: ['UNIQUE (connection_id, recipient_id) — updates pointer without overwriting doodle history', 'BEFORE UPDATE trigger blocks stale/older delivered_at overwrites', 'Cleared on disconnect_active_connection()'],
    rlsRule: 'Recipient SELECT only inside active connection; fetched via get_latest_widget_state() SECURITY DEFINER RPC.',
  },
  {
    name: 'doodle_deliveries & delivery_attempts',
    group: 'Delivery & Widgets',
    summary: 'Atomic, idempotent delivery ledger and attempt audit log tracking draft -> queued -> processing -> delivered -> viewed | failed without overwriting history.',
    keyColumns: ['doodle_id', 'sender_id', 'recipient_id', 'client_operation_id', 'status', 'delivered_at', 'viewed_at'],
    constraints: ['CHECK (sender_id <> recipient_id)', 'UNIQUE (sender_id, client_operation_id)', 'UNIQUE (doodle_id, recipient_id)'],
    rlsRule: 'Active connection sender/recipient SELECT only; writes execute strictly through send_shared_doodle & mark_doodle_viewed SECURITY DEFINER RPCs.',
  },
  {
    name: 'notification_dispatch',
    group: 'Delivery & Widgets',
    summary: 'Per-device FCM & APNs dispatch log with deduplication keys, quiet-hours suppression, and stale token cleanup.',
    keyColumns: ['notification_id', 'delivery_id', 'device_token_id', 'platform', 'dedupe_key', 'provider_status'],
    constraints: ['UNIQUE (dedupe_key) prevents duplicate pushes across retries'],
    rlsRule: 'Recipient SELECT only; written exclusively by send-doodle-push Edge Function.',
  },
  {
    name: 'device_tokens & scheduled_surprises',
    group: 'Delivery & Widgets',
    summary: 'Secure FCM/APNs push token registry and P2 future scheduled surprise reveals.',
    keyColumns: ['platform (ios|android)', 'push_token', 'reveal_at', 'revealed_at'],
    constraints: ['UNIQUE (platform, push_token)', 'Surprises hidden from recipient until reveal_at <= now()'],
    rlsRule: 'Users manage own tokens via RPC; recipients cannot read scheduled surprises before reveal_at.',
  },
];

export interface RoadmapPhaseSpec {
  phase: number;
  title: string;
  priority: 'P0' | 'P1' | 'P2';
  status: 'completed' | 'next' | 'planned';
  deliverables: string[];
}

export const IMPLEMENTATION_ROADMAP: readonly RoadmapPhaseSpec[] = [
  {
    phase: 1,
    title: 'Foundation',
    priority: 'P0',
    status: 'completed',
    deliverables: [
      'Monorepo layout (/mobile Expo, /supabase SQL, /src/shared domain, /src workbench)',
      'Strict TypeScript configs & unit-tested core domain invariants',
      'Dooduo Light/Dark pastel design system & reduced-motion support',
      '5-tab navigation shell (Home, Canvas, Memories, Together, Us) with empty/loading/offline/error states',
      'Complete 20-table PostgreSQL schema + Supabase RLS & private storage migrations',
      'Typed environment configuration & .env.example (zero client secret exposure)',
    ],
  },
  {
    phase: 2,
    title: 'Authentication & Two-Person Pairing',
    priority: 'P0',
    status: 'completed',
    deliverables: [
      'Supabase Auth sign up, login, logout, email verification, password reset & session persistence',
      'Profile setup & editing with validated private avatar uploads (signed URLs)',
      'Atomic SECURITY DEFINER RPCs for pairing codes, invite links, accept/reject/revoke/expiry & disconnect',
      'Server-side sliding-window rate limiting + 10 Dooduo auth & pairing screens + two-account test suite',
    ],
  },
  {
    phase: 3,
    title: 'Doodle Studio (React Native Skia)',
    priority: 'P0',
    status: 'completed',
    deliverables: [
      'Native @shopify/react-native-skia + Reanimated canvas (pen, pencil, marker, eraser, color picker, brush size, backgrounds)',
      'Structured stroke serialization, RDP simplification, PNG/WebP preview export & expo-sqlite local drafts',
      'Private vs Shared Canvas modes with per-author undo/redo, CRDT concurrent merge & Migration 004 backend RPCs',
    ],
  },
  {
    phase: 4,
    title: 'Doodle Delivery, Push & Reveal',
    priority: 'P0',
    status: 'completed',
    deliverables: [
      'Atomic send_shared_doodle RPC + doodle_deliveries / delivery_attempts / notification_dispatch ledger (Migration 005)',
      'Supabase Edge Function (send-doodle-push) dispatching FCM v1 & APNs HTTP/2 with privacy copy & quiet hours',
      'React Native Reanimated envelope reveal, Home latest-doodle card, preserved history & Realtime reconnect sync',
    ],
  },
  {
    phase: 5,
    title: 'Native Home-Screen Widgets',
    priority: 'P0',
    status: 'completed',
    deliverables: [
      'Android Kotlin Jetpack Glance widget (Small/Medium/Large) + WorkManager + AppWidgetManager + native bridge',
      'iOS SwiftUI WidgetKit extension (Small/Medium/Large) + App Group (group.com.dooduo.shared) + TimelineProvider',
      'Migration 006 monotonic guard, get_latest_widget_state & get_authorized_doodle_for_deep_link RPCs + dooduo://doodle/{id} route',
      'Private short-lived signed URL caching, expired URL recovery & immediate cache purge on logout/disconnect',
    ],
  },
  {
    phase: 6,
    title: 'Photos & Shared Memories',
    priority: 'P1',
    status: 'completed',
    deliverables: [
      'Migration 007 (memory_media, album_items, important_dates, storage_cleanup_queue) + 17 SECURITY DEFINER RPCs',
      'Native Expo photo picker, compression & thumbnail generation, private Storage upload queue with idempotent retry',
      'Chronological Month/Year timeline, non-duplicating shared albums, timezone-safe important dates & 30-day recoverable trash',
      'Scheduled cleanup-expired-trash Edge Function verifying zero active references before deleting expired Storage files',
    ],
  },
  {
    phase: 7,
    title: 'Offline-First SQLite & Sync Queue',
    priority: 'P1',
    status: 'next',
    deliverables: [
      'expo-sqlite local cache for doodles, drafts, and pending operation queue',
      'Exponential backoff retry & idempotent client_operation_id reconciliation',
      'Honest sync status UI that never marks queued items as delivered until confirmed',
    ],
  },
  {
    phase: 8,
    title: 'Together Streaks & Daily Activities',
    priority: 'P1',
    status: 'planned',
    deliverables: [
      'Backend timezone/DST-safe shared streak calculation requiring both partners',
      'Daily drawing prompts, this-or-that, and guess-the-drawing challenges',
      'Gentle opt-out toggle for streak reminders & quiet hours enforcement',
    ],
  },
  {
    phase: 9,
    title: 'Hardening, QA & Release',
    priority: 'P2',
    status: 'planned',
    deliverables: [
      'End-to-end two-account acceptance test (User A <-> User B + offline sync + widget update)',
      'RLS penetration audit, rate limiting on invite/auth RPCs, and account deletion flow',
      'EAS production builds for Google Play Internal Testing & Apple TestFlight',
    ],
  },
];

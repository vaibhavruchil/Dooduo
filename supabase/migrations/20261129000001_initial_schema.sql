-- ============================================================================
-- Dooduo Phase 1 Migration 001: Normalized Core PostgreSQL Schema
-- Target: Supabase PostgreSQL 15+
-- Guarantees:
--   * UUID primary keys across all entities
--   * Exactly 2 members per active connection (DB trigger + unique index)
--   * At most 1 active connection per account initially (partial unique index)
--   * Soft-delete trash & recovery metadata on shared memories
--   * Idempotency keys (client_operation_id) for offline-first sync
--   * Non-destructive doodle history (widget_state points to latest doodle)
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- Enums
-- ----------------------------------------------------------------------------
create type public.connection_status as enum ('pending', 'active', 'disconnected');
create type public.connection_member_role as enum ('initiator', 'partner');
create type public.invitation_status as enum ('pending', 'accepted', 'rejected', 'expired', 'revoked');
create type public.canvas_visibility as enum ('shared', 'private');
create type public.delivery_status as enum ('pending', 'delivered', 'viewed', 'failed');
create type public.memory_type as enum ('doodle', 'photo', 'date_milestone', 'note');
create type public.activity_type as enum (
  'doodle_sent',
  'prompt_responded',
  'memory_saved',
  'challenge_completed',
  'photo_shared'
);
create type public.notification_type as enum (
  'new_doodle',
  'new_photo',
  'new_memory',
  'daily_prompt',
  'challenge_response',
  'shared_event',
  'streak_reminder',
  'invitation'
);
create type public.device_platform as enum ('ios', 'android');

-- ----------------------------------------------------------------------------
-- Shared Trigger Functions
-- ----------------------------------------------------------------------------
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. profiles (1:1 with auth.users)
-- ----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 60),
  avatar_storage_path text,
  bio text check (bio is null or char_length(bio) <= 160),
  timezone text not null default 'UTC',
  theme_preference text not null default 'system' check (theme_preference in ('light', 'dark', 'system')),
  reduced_motion boolean not null default false,
  streak_reminders_enabled boolean not null default true,
  lock_screen_preview_enabled boolean not null default false,
  quiet_hours_start time,
  quiet_hours_end time,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 2. connections (private space for exactly two people)
-- ----------------------------------------------------------------------------
create table public.connections (
  id uuid primary key default gen_random_uuid(),
  status public.connection_status not null default 'pending',
  connection_timezone text not null default 'UTC',
  anniversary_date date,
  paired_at timestamptz,
  disconnected_at timestamptz,
  disconnected_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create trigger trg_connections_updated_at
  before update on public.connections
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 3. connection_members (strictly <= 2 active members per connection,
--    and <= 1 active connection per user)
-- ----------------------------------------------------------------------------
create table public.connection_members (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.connection_member_role not null,
  is_active boolean not null default true,
  joined_at timestamptz not null default timezone('utc', now()),
  left_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (connection_id, user_id)
);

-- Enforce at most ONE active connection per user account initially
create unique index idx_connection_members_one_active_per_user
  on public.connection_members (user_id)
  where (is_active = true);

create index idx_connection_members_connection_active
  on public.connection_members (connection_id)
  where (is_active = true);

create or replace function public.enforce_max_two_members()
returns trigger
language plpgsql
as $$
declare
  active_count integer;
begin
  if new.is_active then
    select count(*) into active_count
    from public.connection_members
    where connection_id = new.connection_id
      and is_active = true
      and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);

    if active_count >= 2 then
      raise exception 'A Dooduo connection cannot have more than two active members.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_connection_members_max_two
  before insert or update on public.connection_members
  for each row execute function public.enforce_max_two_members();

create trigger trg_connection_members_updated_at
  before update on public.connection_members
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 4. invitations (one-time pairing codes & unique invite tokens)
-- ----------------------------------------------------------------------------
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  inviter_id uuid not null references public.profiles(id) on delete cascade,
  invitee_id uuid references public.profiles(id) on delete set null,
  pairing_code text not null unique check (pairing_code ~ '^[A-Z0-9]{6,12}$'),
  invite_token uuid not null unique default gen_random_uuid(),
  status public.invitation_status not null default 'pending',
  expires_at timestamptz not null,
  responded_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (inviter_id <> invitee_id)
);

create index idx_invitations_inviter_status on public.invitations (inviter_id, status);
create index idx_invitations_expires_at on public.invitations (expires_at) where (status = 'pending');

create trigger trg_invitations_updated_at
  before update on public.invitations
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 5. canvas_sessions (shared & private persistent drawing canvases)
-- ----------------------------------------------------------------------------
create table public.canvas_sessions (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid references public.connections(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  visibility public.canvas_visibility not null,
  title text not null default 'Untitled Canvas' check (char_length(title) <= 100),
  background_style jsonb not null default '{"type":"solid","color":"#FBF7F2"}'::jsonb,
  aspect_ratio numeric(5,4) not null default 1.0000,
  version integer not null default 1,
  last_edited_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (
    (visibility = 'shared' and connection_id is not null) or
    (visibility = 'private')
  )
);

create index idx_canvas_sessions_owner on public.canvas_sessions (owner_id, visibility);
create index idx_canvas_sessions_connection on public.canvas_sessions (connection_id) where (visibility = 'shared');

create trigger trg_canvas_sessions_updated_at
  before update on public.canvas_sessions
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 6. canvas_strokes (ordered stroke log for deterministic replay & undo/redo)
-- ----------------------------------------------------------------------------
create table public.canvas_strokes (
  id uuid primary key default gen_random_uuid(),
  canvas_session_id uuid not null references public.canvas_sessions(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  client_operation_id uuid not null,
  sequence_number bigint not null,
  tool text not null check (tool in ('pen', 'pencil', 'marker', 'eraser', 'sticker', 'text', 'image')),
  payload jsonb not null,
  is_undone boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  unique (canvas_session_id, client_operation_id)
);

create index idx_canvas_strokes_session_seq on public.canvas_strokes (canvas_session_id, sequence_number);

-- ----------------------------------------------------------------------------
-- 7. doodles (immutable sent & saved doodles — never overwritten on new sends)
-- ----------------------------------------------------------------------------
create table public.doodles (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid references public.connections(id) on delete cascade,
  canvas_session_id uuid references public.canvas_sessions(id) on delete set null,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid references public.profiles(id) on delete set null,
  visibility public.canvas_visibility not null default 'shared',
  client_operation_id uuid not null,
  caption text check (caption is null or char_length(caption) <= 280),
  vector_payload jsonb not null default '{}'::jsonb,
  delivery_status public.delivery_status not null default 'pending',
  sent_at timestamptz,
  delivered_at timestamptz,
  viewed_at timestamptz,
  reply_to_doodle_id uuid references public.doodles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (creator_id, client_operation_id),
  check (
    (visibility = 'shared' and connection_id is not null) or
    (visibility = 'private')
  )
);

create index idx_doodles_connection_sent on public.doodles (connection_id, sent_at desc)
  where (visibility = 'shared');
create index idx_doodles_recipient_status on public.doodles (recipient_id, delivery_status);

create trigger trg_doodles_updated_at
  before update on public.doodles
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 8. doodle_assets (rendered PNG/WebP previews & widget thumbnails in private storage)
-- ----------------------------------------------------------------------------
create table public.doodle_assets (
  id uuid primary key default gen_random_uuid(),
  doodle_id uuid not null references public.doodles(id) on delete cascade,
  variant text not null check (variant in ('full', 'thumbnail', 'widget_preview')),
  storage_path text not null,
  mime_type text not null check (mime_type in ('image/png', 'image/webp', 'image/jpeg')),
  byte_size integer not null check (byte_size > 0 and byte_size <= 15728640),
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  created_at timestamptz not null default timezone('utc', now()),
  unique (doodle_id, variant)
);

-- ----------------------------------------------------------------------------
-- 9. media (photos & future videos shared inside a connection)
-- ----------------------------------------------------------------------------
create table public.media (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  uploader_id uuid not null references public.profiles(id) on delete cascade,
  client_operation_id uuid not null,
  media_kind text not null default 'image' check (media_kind in ('image', 'video')),
  storage_path text not null,
  thumbnail_path text,
  mime_type text not null,
  byte_size integer not null check (byte_size > 0 and byte_size <= 52428800),
  width integer,
  height integer,
  caption text check (caption is null or char_length(caption) <= 500),
  annotations jsonb,
  taken_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (uploader_id, client_operation_id)
);

create index idx_media_connection_created on public.media (connection_id, created_at desc);

create trigger trg_media_updated_at
  before update on public.media
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 10. albums (shared memory collections)
-- ----------------------------------------------------------------------------
create table public.albums (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 80),
  description text check (description is null or char_length(description) <= 300),
  cover_media_id uuid references public.media(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index idx_albums_connection on public.albums (connection_id, created_at desc);

create trigger trg_albums_updated_at
  before update on public.albums
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 11. memories (shared timeline items with recoverable 30-day trash)
-- ----------------------------------------------------------------------------
create table public.memories (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  updated_by uuid references public.profiles(id) on delete set null,
  album_id uuid references public.albums(id) on delete set null,
  memory_type public.memory_type not null,
  doodle_id uuid references public.doodles(id) on delete set null,
  media_id uuid references public.media(id) on delete set null,
  client_operation_id uuid not null,
  title text check (title is null or char_length(title) <= 120),
  caption text check (caption is null or char_length(caption) <= 1000),
  personal_note text check (personal_note is null or char_length(personal_note) <= 2000),
  memory_date date not null default current_date,
  is_important_date boolean not null default false,
  -- Recoverable trash columns (never hard-delete directly without recovery window or confirmation)
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id) on delete set null,
  purge_after timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (created_by, client_operation_id),
  check (
    (deleted_at is null and deleted_by is null and purge_after is null) or
    (deleted_at is not null and deleted_by is not null and purge_after is not null)
  )
);

create index idx_memories_connection_active on public.memories (connection_id, memory_date desc)
  where (deleted_at is null);
create index idx_memories_connection_trash on public.memories (connection_id, purge_after asc)
  where (deleted_at is not null);

create trigger trg_memories_updated_at
  before update on public.memories
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 12. reactions (playful reactions on doodles & memories)
-- ----------------------------------------------------------------------------
create table public.reactions (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null check (target_type in ('doodle', 'memory', 'prompt_response')),
  target_id uuid not null,
  symbol text not null check (char_length(symbol) between 1 and 16),
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, target_type, target_id, symbol)
);

create index idx_reactions_target on public.reactions (connection_id, target_type, target_id);

-- ----------------------------------------------------------------------------
-- 13. activities (qualifying shared interactions for backend streak engine)
-- ----------------------------------------------------------------------------
create table public.activities (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  actor_id uuid not null references public.profiles(id) on delete cascade,
  activity_type public.activity_type not null,
  reference_id uuid,
  local_activity_date date not null,
  created_at timestamptz not null default timezone('utc', now())
);

create index idx_activities_connection_date on public.activities (connection_id, local_activity_date desc);
create index idx_activities_actor_date on public.activities (connection_id, actor_id, local_activity_date);

-- ----------------------------------------------------------------------------
-- 14. streaks (server-computed two-person streak state)
-- ----------------------------------------------------------------------------
create table public.streaks (
  connection_id uuid primary key references public.connections(id) on delete cascade,
  current_streak integer not null default 0 check (current_streak >= 0),
  longest_streak integer not null default 0 check (longest_streak >= 0),
  last_qualified_date date,
  updated_at timestamptz not null default timezone('utc', now())
);

create trigger trg_streaks_updated_at
  before update on public.streaks
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 15. daily_prompts & 16. prompt_responses (daily creative prompts & challenges)
-- ----------------------------------------------------------------------------
create table public.daily_prompts (
  id uuid primary key default gen_random_uuid(),
  prompt_date date not null unique,
  category text not null check (category in ('drawing', 'this_or_that', 'guess_the_drawing', 'question', 'challenge')),
  prompt_text text not null,
  options jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create table public.prompt_responses (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  prompt_id uuid not null references public.daily_prompts(id) on delete cascade,
  responder_id uuid not null references public.profiles(id) on delete cascade,
  client_operation_id uuid not null,
  response_text text check (response_text is null or char_length(response_text) <= 1000),
  selected_option text,
  doodle_id uuid references public.doodles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (connection_id, prompt_id, responder_id),
  unique (responder_id, client_operation_id)
);

create trigger trg_prompt_responses_updated_at
  before update on public.prompt_responses
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 17. notifications (server delivery log with deduplication & privacy controls)
-- ----------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid references public.connections(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  notification_type public.notification_type not null,
  dedupe_key text not null unique,
  deep_link text not null,
  title text not null,
  body_private text not null,
  body_redacted text not null default 'You have a new update in Dooduo.',
  delivery_status public.delivery_status not null default 'pending',
  retry_count integer not null default 0 check (retry_count >= 0),
  last_error text,
  read_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index idx_notifications_recipient_unread on public.notifications (recipient_id, created_at desc)
  where (read_at is null);

create trigger trg_notifications_updated_at
  before update on public.notifications
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 18. widget_state (latest doodle pointer for Android Glance & iOS WidgetKit)
-- ----------------------------------------------------------------------------
create table public.widget_state (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  latest_doodle_id uuid references public.doodles(id) on delete set null,
  sender_id uuid references public.profiles(id) on delete set null,
  preview_storage_path text,
  deep_link text,
  revision integer not null default 1,
  updated_at timestamptz not null default timezone('utc', now()),
  unique (connection_id, recipient_id)
);

create trigger trg_widget_state_updated_at
  before update on public.widget_state
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 19. device_tokens (FCM & APNs push tokens per user device)
-- ----------------------------------------------------------------------------
create table public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform public.device_platform not null,
  push_token text not null,
  device_label text,
  is_active boolean not null default true,
  last_seen_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (platform, push_token)
);

create index idx_device_tokens_user_active on public.device_tokens (user_id) where (is_active = true);

create trigger trg_device_tokens_updated_at
  before update on public.device_tokens
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 20. scheduled_surprises (P2 future scheduled doodles/notes, schema reserved)
-- ----------------------------------------------------------------------------
create table public.scheduled_surprises (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  doodle_id uuid references public.doodles(id) on delete set null,
  note text check (note is null or char_length(note) <= 500),
  reveal_at timestamptz not null,
  revealed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (creator_id <> recipient_id)
);

create index idx_scheduled_surprises_pending on public.scheduled_surprises (connection_id, reveal_at)
  where (revealed_at is null);

create trigger trg_scheduled_surprises_updated_at
  before update on public.scheduled_surprises
  for each row execute function public.handle_updated_at();

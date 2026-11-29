-- ============================================================================
-- Dooduo Phase 4 Migration 005: Doodle Delivery Pipeline, Delivery Attempts,
-- Push Notification Dispatch Ledger, Realtime Publication, and Atomic RPCs
-- Target: Supabase PostgreSQL 15+
-- Guarantees:
--   * Reuses existing doodles, doodle_assets, notifications, device_tokens,
--     widget_state, profiles, connections, connection_members
--   * NEVER weakens any Phase 1, 2, or 3 RLS policy
--   * Enforces 6 delivery states (draft, queued, processing, delivered, viewed, failed)
--   * Prevents arbitrary recipient assignment, self-delivery, private doodle
--     delivery, disconnected-partner sends, duplicate deliveries, & duplicate pushes
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend delivery_status enum non-destructively with Phase 4 lifecycle states
-- ----------------------------------------------------------------------------
alter type public.delivery_status add value if not exists 'draft';
alter type public.delivery_status add value if not exists 'queued';
alter type public.delivery_status add value if not exists 'processing';

-- Add push notification opt-in toggle on profiles alongside quiet hours & privacy
alter table public.profiles
  add column if not exists push_notifications_enabled boolean not null default true;

-- Update default lock-screen redacted copy on notifications to Phase 4 spec
alter table public.notifications
  alter column body_redacted set default 'You received a little surprise on Dooduo.';

-- ----------------------------------------------------------------------------
-- 2. doodle_deliveries: Dedicated, idempotent delivery ledger
--    ("delivered" = accepted by backend & available in recipient inbox;
--     NOT OS push banner display)
-- ----------------------------------------------------------------------------
create table if not exists public.doodle_deliveries (
  id uuid primary key default gen_random_uuid(),
  doodle_id uuid not null references public.doodles(id) on delete cascade,
  connection_id uuid not null references public.connections(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  client_operation_id uuid not null,
  reply_to_doodle_id uuid references public.doodles(id) on delete set null,
  preview_storage_path text,
  status public.delivery_status not null default 'queued',
  attempt_count integer not null default 1 check (attempt_count >= 1),
  queued_at timestamptz not null default timezone('utc', now()),
  processing_started_at timestamptz,
  delivered_at timestamptz,
  viewed_at timestamptz,
  failed_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  -- Database-level guarantees against self-delivery and duplicate deliveries
  check (sender_id <> recipient_id),
  unique (sender_id, client_operation_id),
  unique (doodle_id, recipient_id)
);

create index if not exists idx_doodle_deliveries_recipient_created
  on public.doodle_deliveries (recipient_id, created_at desc);

create index if not exists idx_doodle_deliveries_connection_created
  on public.doodle_deliveries (connection_id, created_at desc);

create index if not exists idx_doodle_deliveries_recipient_unread
  on public.doodle_deliveries (recipient_id, delivered_at desc)
  where (viewed_at is null and status = 'delivered');

drop trigger if exists trg_doodle_deliveries_updated_at on public.doodle_deliveries;
create trigger trg_doodle_deliveries_updated_at
  before update on public.doodle_deliveries
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 3. delivery_attempts: Append-only delivery processing & retry audit log
-- ----------------------------------------------------------------------------
create table if not exists public.delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.doodle_deliveries(id) on delete cascade,
  attempt_number integer not null check (attempt_number >= 1),
  status public.delivery_status not null,
  error_code text,
  error_message text,
  created_at timestamptz not null default timezone('utc', now()),
  unique (delivery_id, attempt_number)
);

create index if not exists idx_delivery_attempts_delivery
  on public.delivery_attempts (delivery_id, attempt_number desc);

-- ----------------------------------------------------------------------------
-- 4. notification_dispatch: Per-device FCM/APNs dispatch & deduplication log
-- ----------------------------------------------------------------------------
create table if not exists public.notification_dispatch (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  delivery_id uuid references public.doodle_deliveries(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  device_token_id uuid references public.device_tokens(id) on delete set null,
  platform public.device_platform not null,
  dedupe_key text not null unique,
  provider_status text not null default 'pending'
    check (provider_status in ('pending', 'sent', 'suppressed_quiet_hours', 'suppressed_disabled', 'token_invalid', 'failed')),
  provider_message_id text,
  error_code text,
  error_message text,
  attempt_count integer not null default 1 check (attempt_count >= 1),
  dispatched_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_notification_dispatch_notification
  on public.notification_dispatch (notification_id, created_at desc);

create index if not exists idx_notification_dispatch_recipient
  on public.notification_dispatch (recipient_id, created_at desc);

drop trigger if exists trg_notification_dispatch_updated_at on public.notification_dispatch;
create trigger trg_notification_dispatch_updated_at
  before update on public.notification_dispatch
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Enable Strict RLS on New Phase 4 Tables (Zero Direct Client Inserts)
-- ----------------------------------------------------------------------------
alter table public.doodle_deliveries enable row level security;
alter table public.delivery_attempts enable row level security;
alter table public.notification_dispatch enable row level security;

drop policy if exists "doodle_deliveries_select_authorized" on public.doodle_deliveries;
create policy "doodle_deliveries_select_authorized"
  on public.doodle_deliveries for select
  using (
    (sender_id = auth.uid() or recipient_id = auth.uid())
    and public.is_active_connection_member(connection_id)
  );

drop policy if exists "delivery_attempts_select_authorized" on public.delivery_attempts;
create policy "delivery_attempts_select_authorized"
  on public.delivery_attempts for select
  using (
    exists (
      select 1 from public.doodle_deliveries dd
      where dd.id = delivery_attempts.delivery_id
        and (dd.sender_id = auth.uid() or dd.recipient_id = auth.uid())
        and public.is_active_connection_member(dd.connection_id)
    )
  );

drop policy if exists "notification_dispatch_select_recipient" on public.notification_dispatch;
create policy "notification_dispatch_select_recipient"
  on public.notification_dispatch for select
  using (recipient_id = auth.uid());

-- Add doodle_deliveries to Supabase Realtime publication when present
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'doodle_deliveries'
    ) then
      execute 'alter publication supabase_realtime add table public.doodle_deliveries';
    end if;
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. RPC: send_shared_doodle(...)
--    Atomic, idempotent delivery workflow. Clients NEVER pass recipient_id.
--    Verifies sender, active connection, shared canvas authorization, rejects
--    private doodles, resolves partner, creates unique delivery & notification,
--    updates widget_state pointer without overwriting doodle history.
-- ----------------------------------------------------------------------------
create or replace function public.send_shared_doodle(
  p_canvas_session_id uuid,
  p_client_operation_id uuid,
  p_vector_payload jsonb default '{}'::jsonb,
  p_caption text default null,
  p_reply_to_doodle_id uuid default null,
  p_preview_storage_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.canvas_sessions%rowtype;
  v_existing_delivery public.doodle_deliveries%rowtype;
  v_existing_doodle public.doodles%rowtype;
  v_existing_notif public.notifications%rowtype;
  v_recipient_id uuid;
  v_sender_name text;
  v_doodle public.doodles%rowtype;
  v_delivery public.doodle_deliveries%rowtype;
  v_notification public.notifications%rowtype;
  v_now timestamptz := timezone('utc', now());
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_client_operation_id is null then
    raise exception 'client_operation_id is required for idempotent delivery.' using errcode = '22023';
  end if;

  -- Idempotency fast-path: repeated requests return the existing delivery without duplicating records
  select * into v_existing_delivery
  from public.doodle_deliveries
  where sender_id = v_uid
    and client_operation_id = p_client_operation_id;

  if found then
    select * into v_existing_doodle from public.doodles where id = v_existing_delivery.doodle_id;
    select * into v_existing_notif from public.notifications where dedupe_key = 'doodle_delivery:' || v_existing_delivery.id::text;

    return jsonb_build_object(
      'idempotent_replay', true,
      'doodle', to_jsonb(v_existing_doodle),
      'delivery', to_jsonb(v_existing_delivery),
      'notification_id', v_existing_notif.id
    );
  end if;

  -- Lock canvas session and validate ownership/visibility/connection
  select * into v_session
  from public.canvas_sessions
  where id = p_canvas_session_id
  for update;

  if not found then
    raise exception 'Canvas session not found.' using errcode = 'P0001';
  end if;

  if v_session.visibility <> 'shared' then
    raise exception 'Private doodles cannot be delivered. Only authorized shared canvases can be sent.'
      using errcode = '42501';
  end if;

  if v_session.connection_id is null then
    raise exception 'Shared canvas is not linked to a valid connection.' using errcode = '42501';
  end if;

  -- Verify active connection membership AND active connection status (reject disconnected partners)
  if not exists (
    select 1
    from public.connection_members cm
    join public.connections c on c.id = cm.connection_id
    where cm.connection_id = v_session.connection_id
      and cm.user_id = v_uid
      and cm.is_active = true
      and c.status = 'active'
  ) then
    raise exception 'Active two-person connection membership is required to send a doodle.'
      using errcode = '42501';
  end if;

  -- Identify the other active member strictly on the backend (never client-supplied)
  select cm.user_id into v_recipient_id
  from public.connection_members cm
  join public.connections c on c.id = cm.connection_id
  where cm.connection_id = v_session.connection_id
    and cm.is_active = true
    and cm.user_id <> v_uid
    and c.status = 'active'
  limit 1;

  if v_recipient_id is null then
    raise exception 'Your partner is not currently connected. Pair or reconnect before sending.'
      using errcode = 'P0001';
  end if;

  if v_recipient_id = v_uid then
    raise exception 'Self-delivery is not allowed.' using errcode = '42501';
  end if;

  -- Validate optional reply_to_doodle_id belongs to the same connection
  if p_reply_to_doodle_id is not null then
    if not exists (
      select 1 from public.doodles rd
      where rd.id = p_reply_to_doodle_id
        and rd.connection_id = v_session.connection_id
        and rd.visibility = 'shared'
    ) then
      raise exception 'Reply target doodle does not belong to this connection.' using errcode = '42501';
    end if;
  end if;

  select display_name into v_sender_name
  from public.profiles
  where id = v_uid;

  -- 1) Persist immutable doodle record (never overwrites prior doodles)
  insert into public.doodles (
    connection_id,
    canvas_session_id,
    creator_id,
    recipient_id,
    visibility,
    client_operation_id,
    caption,
    vector_payload,
    delivery_status,
    sent_at,
    delivered_at,
    reply_to_doodle_id
  )
  values (
    v_session.connection_id,
    v_session.id,
    v_uid,
    v_recipient_id,
    'shared',
    p_client_operation_id,
    case when p_caption is null then null else left(trim(p_caption), 280) end,
    coalesce(p_vector_payload, '{}'::jsonb),
    'delivered',
    v_now,
    v_now,
    p_reply_to_doodle_id
  )
  on conflict (creator_id, client_operation_id) do update
    set delivery_status = 'delivered',
        delivered_at = coalesce(public.doodles.delivered_at, excluded.delivered_at),
        updated_at = v_now
  returning * into v_doodle;

  -- 2) Create unique delivery record transitioning queued -> processing -> delivered
  insert into public.doodle_deliveries (
    doodle_id,
    connection_id,
    sender_id,
    recipient_id,
    client_operation_id,
    reply_to_doodle_id,
    preview_storage_path,
    status,
    attempt_count,
    queued_at,
    processing_started_at,
    delivered_at
  )
  values (
    v_doodle.id,
    v_session.connection_id,
    v_uid,
    v_recipient_id,
    p_client_operation_id,
    p_reply_to_doodle_id,
    p_preview_storage_path,
    'delivered',
    1,
    v_now,
    v_now,
    v_now
  )
  returning * into v_delivery;

  -- 3) Record delivery processing attempt
  insert into public.delivery_attempts (
    delivery_id,
    attempt_number,
    status
  )
  values (
    v_delivery.id,
    1,
    'delivered'
  );

  -- 4) Mark canvas session completed
  update public.canvas_sessions
  set status = 'completed',
      preview_storage_path = coalesce(p_preview_storage_path, preview_storage_path),
      last_edited_by = v_uid
  where id = v_session.id;

  -- 5) Update latest doodle pointer for recipient (does NOT overwrite doodle history)
  insert into public.widget_state (
    connection_id,
    recipient_id,
    latest_doodle_id,
    sender_id,
    preview_storage_path,
    deep_link,
    revision
  )
  values (
    v_session.connection_id,
    v_recipient_id,
    v_doodle.id,
    v_uid,
    p_preview_storage_path,
    'dooduo://doodle/' || v_doodle.id::text,
    1
  )
  on conflict (connection_id, recipient_id) do update
    set latest_doodle_id = excluded.latest_doodle_id,
        sender_id = excluded.sender_id,
        preview_storage_path = excluded.preview_storage_path,
        deep_link = excluded.deep_link,
        revision = public.widget_state.revision + 1,
        updated_at = v_now;

  -- 6) Create deduplicated privacy-preserving notification record for Edge Function push dispatch
  insert into public.notifications (
    connection_id,
    recipient_id,
    sender_id,
    notification_type,
    dedupe_key,
    deep_link,
    title,
    body_private,
    body_redacted,
    delivery_status
  )
  values (
    v_session.connection_id,
    v_recipient_id,
    v_uid,
    'new_doodle',
    'doodle_delivery:' || v_delivery.id::text,
    'dooduo://doodle/' || v_doodle.id::text,
    'Dooduo',
    coalesce(nullif(trim(v_sender_name), ''), 'Your partner') || ' sent you a new doodle.',
    'You received a little surprise on Dooduo.',
    'queued'
  )
  on conflict (dedupe_key) do nothing
  returning * into v_notification;

  return jsonb_build_object(
    'idempotent_replay', false,
    'doodle', to_jsonb(v_doodle),
    'delivery', to_jsonb(v_delivery),
    'notification_id', v_notification.id
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC: mark_doodle_viewed(p_delivery_id)
--    Idempotent: recipient can open the same doodle repeatedly without error;
--    preserves first viewed_at timestamp and marks linked notification read.
-- ----------------------------------------------------------------------------
create or replace function public.mark_doodle_viewed(
  p_delivery_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_delivery public.doodle_deliveries%rowtype;
  v_now timestamptz := timezone('utc', now());
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_delivery
  from public.doodle_deliveries
  where id = p_delivery_id
  for update;

  if not found then
    raise exception 'Doodle delivery not found.' using errcode = 'P0001';
  end if;

  if v_delivery.recipient_id <> v_uid then
    raise exception 'Only the intended recipient can mark this doodle as viewed.' using errcode = '42501';
  end if;

  if not public.is_active_connection_member(v_delivery.connection_id) then
    raise exception 'Connection access has been revoked.' using errcode = '42501';
  end if;

  update public.doodle_deliveries
  set status = 'viewed',
      viewed_at = coalesce(viewed_at, v_now)
  where id = v_delivery.id
  returning * into v_delivery;

  update public.doodles
  set delivery_status = 'viewed',
      viewed_at = coalesce(viewed_at, v_now)
  where id = v_delivery.doodle_id;

  update public.notifications
  set read_at = coalesce(read_at, v_now)
  where dedupe_key = 'doodle_delivery:' || v_delivery.id::text
    and recipient_id = v_uid;

  return jsonb_build_object(
    'delivery', to_jsonb(v_delivery),
    'already_viewed', (v_delivery.viewed_at < v_now)
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC: get_recipient_inbox(p_limit, p_before)
--    Returns full chronological history of received doodles for the active
--    connection along with sender metadata and unread count.
-- ----------------------------------------------------------------------------
create or replace function public.get_recipient_inbox(
  p_limit integer default 30,
  p_before timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_safe_limit integer := greatest(1, least(coalesce(p_limit, 30), 100));
  v_items jsonb;
  v_unread integer := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select count(*) into v_unread
  from public.doodle_deliveries dd
  where dd.recipient_id = v_uid
    and dd.viewed_at is null
    and dd.status = 'delivered'
    and public.is_active_connection_member(dd.connection_id);

  select coalesce(jsonb_agg(row_item), '[]'::jsonb) into v_items
  from (
    select jsonb_build_object(
      'delivery_id', dd.id,
      'doodle_id', dd.doodle_id,
      'connection_id', dd.connection_id,
      'sender_id', dd.sender_id,
      'sender_name', coalesce(p.display_name, 'Your partner'),
      'sender_avatar_path', p.avatar_storage_path,
      'recipient_id', dd.recipient_id,
      'status', dd.status,
      'caption', d.caption,
      'vector_payload', d.vector_payload,
      'preview_storage_path', coalesce(dd.preview_storage_path, da.storage_path),
      'reply_to_doodle_id', dd.reply_to_doodle_id,
      'delivered_at', dd.delivered_at,
      'viewed_at', dd.viewed_at,
      'created_at', dd.created_at
    ) as row_item
    from public.doodle_deliveries dd
    join public.doodles d on d.id = dd.doodle_id
    left join public.profiles p on p.id = dd.sender_id
    left join public.doodle_assets da
      on da.doodle_id = dd.doodle_id and da.variant = 'full'
    where dd.recipient_id = v_uid
      and dd.status in ('delivered', 'viewed')
      and public.is_active_connection_member(dd.connection_id)
      and (p_before is null or dd.created_at < p_before)
    order by dd.created_at desc
    limit v_safe_limit
  ) sub;

  return jsonb_build_object(
    'unread_count', v_unread,
    'items', v_items
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPCs: register_device_push_token & deactivate_device_push_token
--    Securely binds FCM/APNs push tokens to authenticated users with multi-device
--    support and clean token reassignment on device sign-out/account switch.
-- ----------------------------------------------------------------------------
create or replace function public.register_device_push_token(
  p_platform public.device_platform,
  p_push_token text,
  p_device_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_token text := trim(coalesce(p_push_token, ''));
  v_row public.device_tokens%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if char_length(v_clean_token) < 16 or char_length(v_clean_token) > 512 then
    raise exception 'Invalid push notification token length.' using errcode = '22023';
  end if;

  insert into public.device_tokens (
    user_id,
    platform,
    push_token,
    device_label,
    is_active,
    last_seen_at
  )
  values (
    v_uid,
    p_platform,
    v_clean_token,
    case when p_device_label is null then null else left(trim(p_device_label), 80) end,
    true,
    timezone('utc', now())
  )
  on conflict (platform, push_token) do update
    set user_id = v_uid,
        device_label = coalesce(excluded.device_label, public.device_tokens.device_label),
        is_active = true,
        last_seen_at = timezone('utc', now()),
        updated_at = timezone('utc', now())
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.deactivate_device_push_token(
  p_push_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_updated integer := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  update public.device_tokens
  set is_active = false,
      updated_at = timezone('utc', now())
  where user_id = v_uid
    and push_token = trim(coalesce(p_push_token, ''));

  get diagnostics v_updated = row_count;
  return jsonb_build_object('deactivated', v_updated > 0);
end;
$$;

-- ----------------------------------------------------------------------------
-- 10. Lock Down Phase 4 RPC Execution Privileges (Authenticated Users Only)
-- ----------------------------------------------------------------------------
revoke all on function public.send_shared_doodle(uuid, uuid, jsonb, text, uuid, text) from public, anon;
revoke all on function public.mark_doodle_viewed(uuid) from public, anon;
revoke all on function public.get_recipient_inbox(integer, timestamptz) from public, anon;
revoke all on function public.register_device_push_token(public.device_platform, text, text) from public, anon;
revoke all on function public.deactivate_device_push_token(text) from public, anon;

grant execute on function public.send_shared_doodle(uuid, uuid, jsonb, text, uuid, text) to authenticated;
grant execute on function public.mark_doodle_viewed(uuid) to authenticated;
grant execute on function public.get_recipient_inbox(integer, timestamptz) to authenticated;
grant execute on function public.register_device_push_token(public.device_platform, text, text) to authenticated;
grant execute on function public.deactivate_device_push_token(text) to authenticated;

-- ============================================================================
-- Dooduo Phase 5 Migration 006: Native Home-Screen Widgets State Integrity,
-- Out-of-Order Guard, Authorized Widget Fetch RPC, Deep-Link Auth RPC,
-- Disconnect Widget Purge, and Realtime Publication
-- Target: Supabase PostgreSQL 15+
-- Guarantees:
--   * Preserves ALL Phase 1-4 tables, triggers, RPCs, and strict RLS policies
--   * Never weakens RLS or exposes private doodles to widgets or deep links
--   * Prevents stale / out-of-order updates from replacing newer doodles
--   * Never overwrites doodle history when updating widget_state
--   * Clears unauthorized widget pointers cleanly when a pair disconnects
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Enrich public.widget_state with delivered_at + delivery_id metadata
--    for strict chronological & monotonic out-of-order protection
-- ----------------------------------------------------------------------------
alter table public.widget_state
  add column if not exists latest_delivery_id uuid references public.doodle_deliveries(id) on delete set null,
  add column if not exists delivered_at timestamptz,
  add column if not exists background_theme text not null default 'cream';

-- Prevent any non-monotonic revision regression or stale delivered_at overwrite
-- (allows intentional disconnect/clear transitions where latest_doodle_id is null)
create or replace function public.guard_widget_state_monotonic()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    -- Allow explicit clear on disconnect / revocation when revision advances
    if new.latest_doodle_id is null then
      if new.revision <= old.revision then
        new.revision := old.revision + 1;
      end if;
      return new;
    end if;

    -- Block stale or out-of-order updates when a newer doodle is already stored
    if old.latest_doodle_id is not null
       and old.delivered_at is not null
       and new.delivered_at is not null
       and new.delivered_at < old.delivered_at then
      raise exception 'Stale widget update rejected: newer doodle already recorded.'
        using errcode = 'P0001';
    end if;

    -- Always enforce monotonically increasing revision
    if new.revision <= old.revision then
      new.revision := old.revision + 1;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_widget_state_monotonic on public.widget_state;
create trigger trg_widget_state_monotonic
  before update on public.widget_state
  for each row execute function public.guard_widget_state_monotonic();

-- Publish widget_state to Supabase Realtime so connected devices observe
-- both new doodle pointers and disconnect revocations promptly
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'widget_state'
    ) then
      execute 'alter publication supabase_realtime add table public.widget_state';
    end if;
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Enhance send_shared_doodle to populate latest_delivery_id, delivered_at,
--    and background_theme on widget_state without overwriting doodle history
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
  v_bg_theme text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_client_operation_id is null then
    raise exception 'client_operation_id is required for idempotent delivery.' using errcode = '22023';
  end if;

  -- Idempotency fast-path: repeated requests return existing delivery without duplicating records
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

  -- Verify active connection membership AND active connection status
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

  -- Resolve the other active member strictly on the backend (never client-supplied)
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

  -- Validate optional reply_to_doodle_id belongs to the same active shared connection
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

  v_bg_theme := coalesce(
    nullif(p_vector_payload->>'background', ''),
    'cream'
  );
  if v_bg_theme not in ('white', 'cream', 'blush', 'lavender', 'mint', 'grid') then
    v_bg_theme := 'cream';
  end if;

  -- 1) Persist immutable doodle record (never overwrites prior doodle history)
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

  -- 2) Create unique delivery record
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

  -- 5) Atomically advance widget_state pointer for the RECIPIENT ONLY
  --    (never sets widget_state for the sender; never overwrites doodle history)
  insert into public.widget_state (
    connection_id,
    recipient_id,
    latest_doodle_id,
    latest_delivery_id,
    sender_id,
    preview_storage_path,
    background_theme,
    deep_link,
    delivered_at,
    revision
  )
  values (
    v_session.connection_id,
    v_recipient_id,
    v_doodle.id,
    v_delivery.id,
    v_uid,
    p_preview_storage_path,
    v_bg_theme,
    'dooduo://doodle/' || v_doodle.id::text,
    v_now,
    1
  )
  on conflict (connection_id, recipient_id) do update
    set latest_doodle_id = excluded.latest_doodle_id,
        latest_delivery_id = excluded.latest_delivery_id,
        sender_id = excluded.sender_id,
        preview_storage_path = excluded.preview_storage_path,
        background_theme = excluded.background_theme,
        deep_link = excluded.deep_link,
        delivered_at = excluded.delivered_at,
        revision = public.widget_state.revision + 1,
        updated_at = v_now
    where public.widget_state.delivered_at is null
       or excluded.delivered_at >= public.widget_state.delivered_at;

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
-- 3. Clear unauthorized widget pointers on connection disconnect (without
--    deleting doodle history rows; RLS also immediately revokes access)
-- ----------------------------------------------------------------------------
create or replace function public.disconnect_active_connection()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn public.connections%rowtype;
  v_now timestamptz := timezone('utc', now());
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select c.* into v_conn
  from public.connections c
  join public.connection_members cm on cm.connection_id = c.id
  where cm.user_id = v_uid
    and cm.is_active = true
    and c.status in ('pending', 'active')
  for update of c;

  if not found then
    raise exception 'No active connection found to disconnect.' using errcode = 'P0001';
  end if;

  update public.connections
  set status = 'disconnected',
      disconnected_at = v_now,
      disconnected_by = v_uid
  where id = v_conn.id;

  update public.connection_members
  set is_active = false,
      left_at = v_now
  where connection_id = v_conn.id
    and is_active = true;

  update public.invitations
  set status = 'revoked',
      responded_at = v_now
  where connection_id = v_conn.id
    and status = 'pending';

  -- Revoke widget pointers for both former members so synced widgets purge cache cleanly
  update public.widget_state
  set latest_doodle_id = null,
      latest_delivery_id = null,
      sender_id = null,
      preview_storage_path = null,
      deep_link = null,
      delivered_at = null,
      revision = revision + 1,
      updated_at = v_now
  where connection_id = v_conn.id;

  return jsonb_build_object(
    'disconnected', true,
    'connection_id', v_conn.id,
    'disconnected_at', v_now
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC: get_latest_widget_state()
--    Returns ONLY the authenticated user's latest RECEIVED doodle for their
--    active connection (never the local user's own sent doodle; never private
--    doodles; returns 'disconnected' or 'empty' cleanly when applicable).
-- ----------------------------------------------------------------------------
create or replace function public.get_latest_widget_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid;
  v_ws public.widget_state%rowtype;
  v_doodle public.doodles%rowtype;
  v_delivery public.doodle_deliveries%rowtype;
  v_sender_name text;
  v_asset_path text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  -- Check active two-person connection membership
  select c.id into v_conn_id
  from public.connections c
  join public.connection_members cm on cm.connection_id = c.id
  where cm.user_id = v_uid
    and cm.is_active = true
    and c.status = 'active'
  limit 1;

  if v_conn_id is null then
    return jsonb_build_object(
      'status', 'disconnected',
      'widget', null
    );
  end if;

  -- Read recipient-scoped widget_state pointer
  select * into v_ws
  from public.widget_state
  where connection_id = v_conn_id
    and recipient_id = v_uid
  limit 1;

  if not found or v_ws.latest_doodle_id is null then
    return jsonb_build_object(
      'status', 'empty',
      'connection_id', v_conn_id,
      'widget', null
    );
  end if;

  -- Validate doodle is shared, belongs to this connection, and was NOT created by local user
  select * into v_doodle
  from public.doodles
  where id = v_ws.latest_doodle_id
    and connection_id = v_conn_id
    and visibility = 'shared'
    and recipient_id = v_uid
    and creator_id <> v_uid;

  if not found then
    return jsonb_build_object(
      'status', 'empty',
      'connection_id', v_conn_id,
      'widget', null
    );
  end if;

  select * into v_delivery
  from public.doodle_deliveries
  where doodle_id = v_doodle.id
    and recipient_id = v_uid
    and status in ('delivered', 'viewed')
  order by created_at desc
  limit 1;

  select display_name into v_sender_name
  from public.profiles
  where id = v_doodle.creator_id;

  select storage_path into v_asset_path
  from public.doodle_assets
  where doodle_id = v_doodle.id
    and variant in ('widget', 'thumbnail', 'full')
  order by case variant when 'widget' then 1 when 'thumbnail' then 2 else 3 end
  limit 1;

  return jsonb_build_object(
    'status', 'ready',
    'connection_id', v_conn_id,
    'widget', jsonb_build_object(
      'connection_id', v_conn_id,
      'recipient_id', v_uid,
      'latest_doodle_id', v_doodle.id,
      'delivery_id', coalesce(v_ws.latest_delivery_id, v_delivery.id),
      'sender_id', v_doodle.creator_id,
      'sender_name', coalesce(nullif(trim(v_sender_name), ''), 'Your partner'),
      'preview_storage_path', coalesce(v_ws.preview_storage_path, v_asset_path),
      'background_theme', coalesce(v_ws.background_theme, 'cream'),
      'caption', v_doodle.caption,
      'deep_link', coalesce(v_ws.deep_link, 'dooduo://doodle/' || v_doodle.id::text),
      'revision', v_ws.revision,
      'delivered_at', coalesce(v_ws.delivered_at, v_delivery.delivered_at, v_doodle.delivered_at, v_doodle.created_at),
      'is_unread', (v_delivery.viewed_at is null)
    )
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC: get_authorized_doodle_for_deep_link(p_doodle_id)
--    Validates widget/notification deep link dooduo://doodle/{id}.
--    NEVER exposes private doodles, deleted doodles, or disconnected pairs.
-- ----------------------------------------------------------------------------
create or replace function public.get_authorized_doodle_for_deep_link(
  p_doodle_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_doodle public.doodles%rowtype;
  v_delivery public.doodle_deliveries%rowtype;
  v_sender_name text;
  v_sender_avatar text;
  v_asset_path text;
begin
  if v_uid is null then
    return jsonb_build_object(
      'authorized', false,
      'reason', 'session_expired',
      'item', null
    );
  end if;

  if p_doodle_id is null then
    return jsonb_build_object(
      'authorized', false,
      'reason', 'invalid_id',
      'item', null
    );
  end if;

  select * into v_doodle
  from public.doodles
  where id = p_doodle_id;

  if not found then
    return jsonb_build_object(
      'authorized', false,
      'reason', 'not_found',
      'item', null
    );
  end if;

  -- Strictly block private doodles from ever opening via widget deep links
  if v_doodle.visibility <> 'shared' or v_doodle.connection_id is null then
    return jsonb_build_object(
      'authorized', false,
      'reason', 'private_doodle_forbidden',
      'item', null
    );
  end if;

  -- Verify active connection membership
  if not public.is_active_connection_member(v_doodle.connection_id) then
    return jsonb_build_object(
      'authorized', false,
      'reason', 'disconnected_or_unauthorized',
      'item', null
    );
  end if;

  -- Verify caller is either the authorized recipient or sender on this shared doodle
  if v_doodle.recipient_id <> v_uid and v_doodle.creator_id <> v_uid then
    return jsonb_build_object(
      'authorized', false,
      'reason', 'unauthorized',
      'item', null
    );
  end if;

  select * into v_delivery
  from public.doodle_deliveries
  where doodle_id = v_doodle.id
  order by created_at desc
  limit 1;

  select display_name, avatar_storage_path
    into v_sender_name, v_sender_avatar
  from public.profiles
  where id = v_doodle.creator_id;

  select storage_path into v_asset_path
  from public.doodle_assets
  where doodle_id = v_doodle.id
    and variant in ('full', 'widget', 'thumbnail')
  order by case variant when 'full' then 1 when 'widget' then 2 else 3 end
  limit 1;

  return jsonb_build_object(
    'authorized', true,
    'reason', 'ok',
    'item', jsonb_build_object(
      'delivery_id', coalesce(v_delivery.id, v_doodle.id),
      'doodle_id', v_doodle.id,
      'connection_id', v_doodle.connection_id,
      'sender_id', v_doodle.creator_id,
      'sender_name', coalesce(nullif(trim(v_sender_name), ''), 'Your partner'),
      'sender_avatar_path', v_sender_avatar,
      'recipient_id', coalesce(v_doodle.recipient_id, v_uid),
      'status', coalesce(v_delivery.status, v_doodle.delivery_status),
      'caption', v_doodle.caption,
      'vector_payload', v_doodle.vector_payload,
      'preview_storage_path', coalesce(v_delivery.preview_storage_path, v_asset_path),
      'reply_to_doodle_id', v_doodle.reply_to_doodle_id,
      'delivered_at', coalesce(v_delivery.delivered_at, v_doodle.delivered_at),
      'viewed_at', coalesce(v_delivery.viewed_at, v_doodle.viewed_at),
      'created_at', v_doodle.created_at
    )
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Lock Down Phase 5 RPC Privileges (Authenticated Users Only)
-- ----------------------------------------------------------------------------
revoke all on function public.get_latest_widget_state() from public, anon;
revoke all on function public.get_authorized_doodle_for_deep_link(uuid) from public, anon;

grant execute on function public.get_latest_widget_state() to authenticated;
grant execute on function public.get_authorized_doodle_for_deep_link(uuid) to authenticated;

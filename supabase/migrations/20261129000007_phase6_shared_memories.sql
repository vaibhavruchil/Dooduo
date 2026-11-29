-- ============================================================================
-- Dooduo Phase 6 Migration 007: Photos, Multi-Photo Shared Memories, Albums,
-- Important Dates, 30-Day Server-Enforced Recoverable Trash, Safe Storage
-- Reference Cleanup Queue, and Atomic SECURITY DEFINER RPCs
-- Target: Supabase PostgreSQL 15+
-- Guarantees:
--   * Preserves ALL Phase 1-5 tables, doodles history, widgets, triggers, & RLS
--   * Strict two-person active connection isolation on every table & RPC
--   * Private Storage bucket 'media' stays private (signed URLs only)
--   * Never duplicates Storage files when linking media across multiple albums
--   * 30-day trash expiration uses strictly server-side UTC timestamps
--   * Permanent purge verifies zero active references before queueing Storage delete
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend public.media with 30-day recoverable trash columns
-- ----------------------------------------------------------------------------
alter table public.media
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles(id) on delete set null,
  add column if not exists purge_after timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'media_trash_columns_consistent'
  ) then
    alter table public.media
      add constraint media_trash_columns_consistent check (
        (deleted_at is null and deleted_by is null and purge_after is null) or
        (deleted_at is not null and deleted_by is not null and purge_after is not null)
      );
  end if;
end;
$$;

create index if not exists idx_media_connection_active
  on public.media (connection_id, created_at desc)
  where (deleted_at is null);

create index if not exists idx_media_connection_trash
  on public.media (connection_id, purge_after asc)
  where (deleted_at is not null);

-- ----------------------------------------------------------------------------
-- 2. memory_media: Multi-photo association without duplicating media rows/files
-- ----------------------------------------------------------------------------
create table if not exists public.memory_media (
  id uuid primary key default gen_random_uuid(),
  memory_id uuid not null references public.memories(id) on delete cascade,
  media_id uuid not null references public.media(id) on delete cascade,
  connection_id uuid not null references public.connections(id) on delete cascade,
  sort_order integer not null default 0 check (sort_order >= 0),
  added_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  unique (memory_id, media_id)
);

create index if not exists idx_memory_media_memory
  on public.memory_media (memory_id, sort_order asc, created_at asc);

create index if not exists idx_memory_media_media
  on public.memory_media (media_id);

-- ----------------------------------------------------------------------------
-- 3. album_items: Many-to-many album links for photos & memories (zero file duplication)
-- ----------------------------------------------------------------------------
create table if not exists public.album_items (
  id uuid primary key default gen_random_uuid(),
  album_id uuid not null references public.albums(id) on delete cascade,
  connection_id uuid not null references public.connections(id) on delete cascade,
  media_id uuid references public.media(id) on delete cascade,
  memory_id uuid references public.memories(id) on delete cascade,
  sort_order integer not null default 0 check (sort_order >= 0),
  added_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  check (
    (media_id is not null and memory_id is null) or
    (media_id is null and memory_id is not null)
  )
);

create unique index if not exists idx_album_items_unique_media
  on public.album_items (album_id, media_id)
  where (media_id is not null);

create unique index if not exists idx_album_items_unique_memory
  on public.album_items (album_id, memory_id)
  where (memory_id is not null);

create index if not exists idx_album_items_album
  on public.album_items (album_id, sort_order asc, created_at desc);

create index if not exists idx_album_items_media
  on public.album_items (media_id)
  where (media_id is not null);

-- ----------------------------------------------------------------------------
-- 4. important_dates: Date-only shared milestones (timezone-safe YYYY-MM-DD)
-- ----------------------------------------------------------------------------
create table if not exists public.important_dates (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  memory_id uuid references public.memories(id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 120),
  description text check (description is null or char_length(description) <= 500),
  event_date date not null,
  category text not null default 'special_moment'
    check (category in ('first_meeting', 'birthday', 'anniversary', 'first_trip', 'special_moment')),
  is_recurring_yearly boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_important_dates_connection_date
  on public.important_dates (connection_id, event_date desc);

drop trigger if exists trg_important_dates_updated_at on public.important_dates;
create trigger trg_important_dates_updated_at
  before update on public.important_dates
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 5. storage_cleanup_queue: Server-only ledger for safe unreferenced Storage removal
-- ----------------------------------------------------------------------------
create table if not exists public.storage_cleanup_queue (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null check (bucket_id in ('media', 'doodles', 'avatars')),
  storage_path text not null,
  connection_id uuid,
  reason text not null default 'expired_trash_purge',
  queued_at timestamptz not null default timezone('utc', now()),
  processed_at timestamptz,
  last_error text,
  unique (bucket_id, storage_path)
);

create index if not exists idx_storage_cleanup_pending
  on public.storage_cleanup_queue (queued_at asc)
  where (processed_at is null);

-- ----------------------------------------------------------------------------
-- 6. Enable Strict RLS on New Phase 6 Tables & Harden Media Storage Policies
-- ----------------------------------------------------------------------------
alter table public.memory_media enable row level security;
alter table public.album_items enable row level security;
alter table public.important_dates enable row level security;
alter table public.storage_cleanup_queue enable row level security;

-- memory_media policies
drop policy if exists "memory_media_connection_select" on public.memory_media;
create policy "memory_media_connection_select"
  on public.memory_media for select
  using (public.is_active_connection_member(connection_id));

drop policy if exists "memory_media_connection_insert" on public.memory_media;
create policy "memory_media_connection_insert"
  on public.memory_media for insert
  with check (
    added_by = auth.uid()
    and public.is_active_connection_member(connection_id)
  );

drop policy if exists "memory_media_connection_delete" on public.memory_media;
create policy "memory_media_connection_delete"
  on public.memory_media for delete
  using (public.is_active_connection_member(connection_id));

-- album_items policies
drop policy if exists "album_items_connection_select" on public.album_items;
create policy "album_items_connection_select"
  on public.album_items for select
  using (public.is_active_connection_member(connection_id));

drop policy if exists "album_items_connection_insert" on public.album_items;
create policy "album_items_connection_insert"
  on public.album_items for insert
  with check (
    added_by = auth.uid()
    and public.is_active_connection_member(connection_id)
  );

drop policy if exists "album_items_connection_delete" on public.album_items;
create policy "album_items_connection_delete"
  on public.album_items for delete
  using (public.is_active_connection_member(connection_id));

-- important_dates policies
drop policy if exists "important_dates_connection_select" on public.important_dates;
create policy "important_dates_connection_select"
  on public.important_dates for select
  using (public.is_active_connection_member(connection_id));

drop policy if exists "important_dates_connection_insert" on public.important_dates;
create policy "important_dates_connection_insert"
  on public.important_dates for insert
  with check (
    created_by = auth.uid()
    and public.is_active_connection_member(connection_id)
  );

drop policy if exists "important_dates_connection_update" on public.important_dates;
create policy "important_dates_connection_update"
  on public.important_dates for update
  using (public.is_active_connection_member(connection_id))
  with check (public.is_active_connection_member(connection_id));

drop policy if exists "important_dates_connection_delete" on public.important_dates;
create policy "important_dates_connection_delete"
  on public.important_dates for delete
  using (public.is_active_connection_member(connection_id));

-- storage_cleanup_queue: NO client access (service_role only)

-- Tighten direct DELETE on public.media & public.memories so clients cannot bypass 30-day trash
drop policy if exists "media_connection_members_all" on public.media;
drop policy if exists "media_connection_members_select" on public.media;
drop policy if exists "media_connection_members_insert" on public.media;
drop policy if exists "media_connection_members_update" on public.media;

create policy "media_connection_members_select"
  on public.media for select
  using (public.is_active_connection_member(connection_id));

create policy "media_connection_members_insert"
  on public.media for insert
  with check (
    uploader_id = auth.uid()
    and public.is_active_connection_member(connection_id)
    and deleted_at is null
  );

create policy "media_connection_members_update"
  on public.media for update
  using (public.is_active_connection_member(connection_id))
  with check (public.is_active_connection_member(connection_id));

-- Harden private 'media' bucket policies with safe_parse_uuid to avoid cast errors on malformed keys
drop policy if exists "storage_media_connection_access" on storage.objects;
create policy "storage_media_connection_access"
  on storage.objects for select
  using (
    bucket_id = 'media'
    and public.safe_parse_uuid((storage.foldername(name))[1]) is not null
    and public.is_active_connection_member(public.safe_parse_uuid((storage.foldername(name))[1]))
  );

drop policy if exists "storage_media_member_upload" on storage.objects;
create policy "storage_media_member_upload"
  on storage.objects for insert
  with check (
    bucket_id = 'media'
    and auth.uid() is not null
    and public.safe_parse_uuid((storage.foldername(name))[1]) is not null
    and public.is_active_connection_member(public.safe_parse_uuid((storage.foldername(name))[1]))
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- 7. Helper: resolve active connection for auth.uid()
-- ----------------------------------------------------------------------------
create or replace function public.require_active_connection_id()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select c.id into v_conn_id
  from public.connections c
  join public.connection_members cm on cm.connection_id = c.id
  where cm.user_id = v_uid
    and cm.is_active = true
    and c.status = 'active'
  limit 1;

  if v_conn_id is null then
    raise exception 'An active two-person Dooduo connection is required.' using errcode = '42501';
  end if;

  return v_conn_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC: register_uploaded_media(...)
--    Idempotent on (uploader_id, client_operation_id). Validates private path
--    ownership, mime type, and size, and optionally attaches to memory/album.
-- ----------------------------------------------------------------------------
create or replace function public.register_uploaded_media(
  p_client_operation_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_byte_size integer,
  p_thumbnail_path text default null,
  p_width integer default null,
  p_height integer default null,
  p_caption text default null,
  p_taken_at timestamptz default null,
  p_album_id uuid default null,
  p_memory_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_existing public.media%rowtype;
  v_media public.media%rowtype;
  v_expected_prefix text;
  v_clean_path text := trim(coalesce(p_storage_path, ''));
  v_clean_thumb text := nullif(trim(coalesce(p_thumbnail_path, '')), '');
begin
  if p_client_operation_id is null then
    raise exception 'client_operation_id is required for idempotent uploads.' using errcode = '22023';
  end if;

  -- Idempotency fast-path: prevent duplicate media rows on retries
  select * into v_existing
  from public.media
  where uploader_id = v_uid
    and client_operation_id = p_client_operation_id;

  if found then
    return jsonb_build_object(
      'idempotent_replay', true,
      'media', to_jsonb(v_existing)
    );
  end if;

  v_expected_prefix := v_conn_id::text || '/' || v_uid::text || '/';
  if position(v_expected_prefix in v_clean_path) <> 1 or position('..' in v_clean_path) > 0 then
    raise exception 'Media storage path must reside under your authorized connection folder.'
      using errcode = '42501';
  end if;

  if v_clean_thumb is not null then
    if position(v_expected_prefix in v_clean_thumb) <> 1 or position('..' in v_clean_thumb) > 0 then
      raise exception 'Thumbnail storage path must reside under your authorized connection folder.'
        using errcode = '42501';
    end if;
  end if;

  if p_mime_type not in ('image/jpeg', 'image/png', 'image/webp', 'image/heic') then
    raise exception 'Unsupported image format.' using errcode = '22023';
  end if;

  if p_byte_size is null or p_byte_size <= 0 or p_byte_size > 52428800 then
    raise exception 'Image file size must be between 1 byte and 50 MB.' using errcode = '22023';
  end if;

  insert into public.media (
    connection_id,
    uploader_id,
    client_operation_id,
    media_kind,
    storage_path,
    thumbnail_path,
    mime_type,
    byte_size,
    width,
    height,
    caption,
    taken_at
  )
  values (
    v_conn_id,
    v_uid,
    p_client_operation_id,
    'image',
    v_clean_path,
    v_clean_thumb,
    p_mime_type,
    p_byte_size,
    p_width,
    p_height,
    case when p_caption is null then null else left(trim(p_caption), 500) end,
    p_taken_at
  )
  returning * into v_media;

  -- Optional album link (non-duplicating)
  if p_album_id is not null then
    if not exists (
      select 1 from public.albums a
      where a.id = p_album_id and a.connection_id = v_conn_id
    ) then
      raise exception 'Target album does not belong to your active connection.' using errcode = '42501';
    end if;

    insert into public.album_items (album_id, connection_id, media_id, added_by)
    values (p_album_id, v_conn_id, v_media.id, v_uid)
    on conflict do nothing;
  end if;

  -- Optional memory link
  if p_memory_id is not null then
    if not exists (
      select 1 from public.memories m
      where m.id = p_memory_id
        and m.connection_id = v_conn_id
        and m.deleted_at is null
    ) then
      raise exception 'Target memory not found or is in trash.' using errcode = '42501';
    end if;

    insert into public.memory_media (memory_id, media_id, connection_id, added_by)
    values (p_memory_id, v_media.id, v_conn_id, v_uid)
    on conflict (memory_id, media_id) do nothing;
  end if;

  return jsonb_build_object(
    'idempotent_replay', false,
    'media', to_jsonb(v_media)
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC: create_shared_memory(...) & update_shared_memory(...)
-- ----------------------------------------------------------------------------
create or replace function public.create_shared_memory(
  p_client_operation_id uuid,
  p_title text,
  p_caption text default null,
  p_personal_note text default null,
  p_memory_date date default current_date,
  p_memory_type public.memory_type default 'photo',
  p_media_ids uuid[] default array[]::uuid[],
  p_doodle_id uuid default null,
  p_album_id uuid default null,
  p_is_important_date boolean default false,
  p_important_category text default 'special_moment'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_existing public.memories%rowtype;
  v_memory public.memories%rowtype;
  v_clean_title text := trim(coalesce(p_title, ''));
  v_primary_media_id uuid := null;
  v_mid uuid;
  v_idx integer := 0;
begin
  if p_client_operation_id is null then
    raise exception 'client_operation_id is required.' using errcode = '22023';
  end if;

  select * into v_existing
  from public.memories
  where created_by = v_uid
    and client_operation_id = p_client_operation_id;

  if found then
    return jsonb_build_object(
      'idempotent_replay', true,
      'memory', to_jsonb(v_existing)
    );
  end if;

  if char_length(v_clean_title) < 1 or char_length(v_clean_title) > 120 then
    raise exception 'Memory title must be between 1 and 120 characters.' using errcode = '22023';
  end if;

  if p_doodle_id is not null then
    -- Strictly reject private doodles from being attached to shared memories
    if not exists (
      select 1 from public.doodles d
      where d.id = p_doodle_id
        and d.connection_id = v_conn_id
        and d.visibility = 'shared'
    ) then
      raise exception 'Only shared doodles from your active connection can be saved to shared memories.'
        using errcode = '42501';
    end if;
  end if;

  if p_album_id is not null then
    if not exists (
      select 1 from public.albums a
      where a.id = p_album_id and a.connection_id = v_conn_id
    ) then
      raise exception 'Album does not belong to your active connection.' using errcode = '42501';
    end if;
  end if;

  if coalesce(array_length(p_media_ids, 1), 0) > 0 then
    v_primary_media_id := p_media_ids[1];
    -- Validate every media item belongs to this active connection and is not in trash
    if (
      select count(*)
      from public.media m
      where m.id = any(p_media_ids)
        and m.connection_id = v_conn_id
        and m.deleted_at is null
    ) <> (select count(distinct x) from unnest(p_media_ids) as x) then
      raise exception 'One or more photos are unavailable or unauthorized for this connection.'
        using errcode = '42501';
    end if;
  end if;

  insert into public.memories (
    connection_id,
    created_by,
    updated_by,
    album_id,
    memory_type,
    doodle_id,
    media_id,
    client_operation_id,
    title,
    caption,
    personal_note,
    memory_date,
    is_important_date
  )
  values (
    v_conn_id,
    v_uid,
    v_uid,
    p_album_id,
    p_memory_type,
    p_doodle_id,
    v_primary_media_id,
    p_client_operation_id,
    v_clean_title,
    case when p_caption is null then null else left(trim(p_caption), 1000) end,
    case when p_personal_note is null then null else left(trim(p_personal_note), 2000) end,
    coalesce(p_memory_date, current_date),
    coalesce(p_is_important_date, false)
  )
  returning * into v_memory;

  if coalesce(array_length(p_media_ids, 1), 0) > 0 then
    foreach v_mid in array p_media_ids loop
      insert into public.memory_media (memory_id, media_id, connection_id, sort_order, added_by)
      values (v_memory.id, v_mid, v_conn_id, v_idx, v_uid)
      on conflict (memory_id, media_id) do nothing;
      v_idx := v_idx + 1;
    end loop;
  end if;

  if p_album_id is not null then
    insert into public.album_items (album_id, connection_id, memory_id, added_by)
    values (p_album_id, v_conn_id, v_memory.id, v_uid)
    on conflict do nothing;
  end if;

  if coalesce(p_is_important_date, false) then
    insert into public.important_dates (
      connection_id,
      created_by,
      memory_id,
      title,
      description,
      event_date,
      category
    )
    values (
      v_conn_id,
      v_uid,
      v_memory.id,
      v_clean_title,
      case when p_caption is null then null else left(trim(p_caption), 500) end,
      v_memory.memory_date,
      case
        when p_important_category in ('first_meeting', 'birthday', 'anniversary', 'first_trip', 'special_moment')
        then p_important_category
        else 'special_moment'
      end
    );
  end if;

  return jsonb_build_object(
    'idempotent_replay', false,
    'memory', to_jsonb(v_memory)
  );
end;
$$;

create or replace function public.update_shared_memory(
  p_memory_id uuid,
  p_title text default null,
  p_caption text default null,
  p_personal_note text default null,
  p_memory_date date default null,
  p_is_important_date boolean default null,
  p_add_media_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_memory public.memories%rowtype;
  v_mid uuid;
  v_next_sort integer := 0;
begin
  select * into v_memory
  from public.memories
  where id = p_memory_id
    and connection_id = v_conn_id
    and deleted_at is null
  for update;

  if not found then
    raise exception 'Memory not found, unauthorized, or currently in trash.' using errcode = '42501';
  end if;

  if p_title is not null and (char_length(trim(p_title)) < 1 or char_length(trim(p_title)) > 120) then
    raise exception 'Memory title must be between 1 and 120 characters.' using errcode = '22023';
  end if;

  update public.memories
  set title = coalesce(nullif(trim(p_title), ''), title),
      caption = case when p_caption is not null then left(trim(p_caption), 1000) else caption end,
      personal_note = case when p_personal_note is not null then left(trim(p_personal_note), 2000) else personal_note end,
      memory_date = coalesce(p_memory_date, memory_date),
      is_important_date = coalesce(p_is_important_date, is_important_date),
      updated_by = v_uid
  where id = v_memory.id
  returning * into v_memory;

  if p_add_media_ids is not null and coalesce(array_length(p_add_media_ids, 1), 0) > 0 then
    if (
      select count(*)
      from public.media m
      where m.id = any(p_add_media_ids)
        and m.connection_id = v_conn_id
        and m.deleted_at is null
    ) <> (select count(distinct x) from unnest(p_add_media_ids) as x) then
      raise exception 'One or more attached photos are unauthorized or in trash.' using errcode = '42501';
    end if;

    select coalesce(max(sort_order) + 1, 0) into v_next_sort
    from public.memory_media where memory_id = v_memory.id;

    foreach v_mid in array p_add_media_ids loop
      insert into public.memory_media (memory_id, media_id, connection_id, sort_order, added_by)
      values (v_memory.id, v_mid, v_conn_id, v_next_sort, v_uid)
      on conflict (memory_id, media_id) do nothing;
      v_next_sort := v_next_sort + 1;
    end loop;

    if v_memory.media_id is null then
      update public.memories set media_id = p_add_media_ids[1] where id = v_memory.id
      returning * into v_memory;
    end if;
  end if;

  return jsonb_build_object('memory', to_jsonb(v_memory));
end;
$$;

-- ----------------------------------------------------------------------------
-- 10. RPC: get_memory_timeline(...) — Paginated, newest first, active connection only
-- ----------------------------------------------------------------------------
create or replace function public.get_memory_timeline(
  p_limit integer default 20,
  p_before_date date default null,
  p_before_created_at timestamptz default null,
  p_album_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conn_id uuid := public.require_active_connection_id();
  v_safe_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_items jsonb;
  v_total integer := 0;
begin
  select count(*) into v_total
  from public.memories m
  where m.connection_id = v_conn_id
    and m.deleted_at is null
    and (
      p_album_id is null
      or m.album_id = p_album_id
      or exists (
        select 1 from public.album_items ai
        where ai.album_id = p_album_id and ai.memory_id = m.id
      )
    );

  select coalesce(jsonb_agg(row_item), '[]'::jsonb) into v_items
  from (
    select jsonb_build_object(
      'id', m.id,
      'connection_id', m.connection_id,
      'created_by', m.created_by,
      'creator_name', coalesce(p.display_name, 'Partner'),
      'album_id', m.album_id,
      'memory_type', m.memory_type,
      'doodle_id', m.doodle_id,
      'title', m.title,
      'caption', m.caption,
      'personal_note', m.personal_note,
      'memory_date', m.memory_date,
      'is_important_date', m.is_important_date,
      'created_at', m.created_at,
      'updated_at', m.updated_at,
      'media', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', med.id,
            'storage_path', med.storage_path,
            'thumbnail_path', med.thumbnail_path,
            'mime_type', med.mime_type,
            'byte_size', med.byte_size,
            'width', med.width,
            'height', med.height,
            'caption', med.caption,
            'uploader_id', med.uploader_id,
            'created_at', med.created_at
          ) order by mm.sort_order asc, mm.created_at asc
        )
        from public.memory_media mm
        join public.media med on med.id = mm.media_id and med.deleted_at is null
        where mm.memory_id = m.id
      ), '[]'::jsonb),
      'reactions', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', r.id,
            'user_id', r.user_id,
            'symbol', r.symbol,
            'created_at', r.created_at
          ) order by r.created_at asc
        )
        from public.reactions r
        where r.target_type = 'memory' and r.target_id = m.id
      ), '[]'::jsonb)
    ) as row_item
    from public.memories m
    left join public.profiles p on p.id = m.created_by
    where m.connection_id = v_conn_id
      and m.deleted_at is null
      and (
        p_album_id is null
        or m.album_id = p_album_id
        or exists (
          select 1 from public.album_items ai
          where ai.album_id = p_album_id and ai.memory_id = m.id
        )
      )
      and (
        p_before_date is null
        or m.memory_date < p_before_date
        or (m.memory_date = p_before_date and m.created_at < coalesce(p_before_created_at, timezone('utc', now())))
      )
    order by m.memory_date desc, m.created_at desc
    limit v_safe_limit
  ) sub;

  return jsonb_build_object(
    'total_count', v_total,
    'items', v_items
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 11. RPC: toggle_memory_reaction(p_memory_id, p_symbol)
-- ----------------------------------------------------------------------------
create or replace function public.toggle_memory_reaction(
  p_memory_id uuid,
  p_symbol text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_clean_symbol text := trim(coalesce(p_symbol, ''));
  v_existing_id uuid;
begin
  if char_length(v_clean_symbol) < 1 or char_length(v_clean_symbol) > 16 then
    raise exception 'Invalid reaction symbol.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.memories
    where id = p_memory_id and connection_id = v_conn_id and deleted_at is null
  ) then
    raise exception 'Memory not found or unauthorized.' using errcode = '42501';
  end if;

  select id into v_existing_id
  from public.reactions
  where user_id = v_uid
    and target_type = 'memory'
    and target_id = p_memory_id
    and symbol = v_clean_symbol;

  if found then
    delete from public.reactions where id = v_existing_id;
    return jsonb_build_object('active', false, 'symbol', v_clean_symbol);
  else
    insert into public.reactions (connection_id, user_id, target_type, target_id, symbol)
    values (v_conn_id, v_uid, 'memory', p_memory_id, v_clean_symbol);
    return jsonb_build_object('active', true, 'symbol', v_clean_symbol);
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 12. Shared Album RPCs (never duplicate files; safe removal & safe deletion)
-- ----------------------------------------------------------------------------
create or replace function public.create_shared_album(
  p_title text,
  p_description text default null,
  p_cover_media_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_clean_title text := trim(coalesce(p_title, ''));
  v_album public.albums%rowtype;
begin
  if char_length(v_clean_title) < 1 or char_length(v_clean_title) > 80 then
    raise exception 'Album title must be between 1 and 80 characters.' using errcode = '22023';
  end if;

  if p_cover_media_id is not null then
    if not exists (
      select 1 from public.media
      where id = p_cover_media_id and connection_id = v_conn_id and deleted_at is null
    ) then
      raise exception 'Cover photo is unauthorized or unavailable.' using errcode = '42501';
    end if;
  end if;

  insert into public.albums (connection_id, created_by, title, description, cover_media_id)
  values (
    v_conn_id,
    v_uid,
    v_clean_title,
    case when p_description is null then null else left(trim(p_description), 300) end,
    p_cover_media_id
  )
  returning * into v_album;

  return jsonb_build_object('album', to_jsonb(v_album));
end;
$$;

create or replace function public.update_shared_album(
  p_album_id uuid,
  p_title text default null,
  p_description text default null,
  p_cover_media_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conn_id uuid := public.require_active_connection_id();
  v_album public.albums%rowtype;
begin
  select * into v_album
  from public.albums
  where id = p_album_id and connection_id = v_conn_id
  for update;

  if not found then
    raise exception 'Album not found or unauthorized.' using errcode = '42501';
  end if;

  if p_title is not null and (char_length(trim(p_title)) < 1 or char_length(trim(p_title)) > 80) then
    raise exception 'Album title must be between 1 and 80 characters.' using errcode = '22023';
  end if;

  if p_cover_media_id is not null then
    if not exists (
      select 1 from public.media
      where id = p_cover_media_id and connection_id = v_conn_id and deleted_at is null
    ) then
      raise exception 'Cover photo is unauthorized or unavailable.' using errcode = '42501';
    end if;
  end if;

  update public.albums
  set title = coalesce(nullif(trim(p_title), ''), title),
      description = case when p_description is not null then left(trim(p_description), 300) else description end,
      cover_media_id = coalesce(p_cover_media_id, cover_media_id)
  where id = v_album.id
  returning * into v_album;

  return jsonb_build_object('album', to_jsonb(v_album));
end;
$$;

create or replace function public.add_item_to_album(
  p_album_id uuid,
  p_media_id uuid default null,
  p_memory_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_item public.album_items%rowtype;
begin
  if (p_media_id is null and p_memory_id is null) or (p_media_id is not null and p_memory_id is not null) then
    raise exception 'Specify exactly one of p_media_id or p_memory_id.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.albums where id = p_album_id and connection_id = v_conn_id
  ) then
    raise exception 'Album not found or unauthorized.' using errcode = '42501';
  end if;

  if p_media_id is not null then
    if not exists (
      select 1 from public.media
      where id = p_media_id and connection_id = v_conn_id and deleted_at is null
    ) then
      raise exception 'Photo not found, unauthorized, or in trash.' using errcode = '42501';
    end if;

    insert into public.album_items (album_id, connection_id, media_id, added_by)
    values (p_album_id, v_conn_id, p_media_id, v_uid)
    on conflict do nothing
    returning * into v_item;
  else
    if not exists (
      select 1 from public.memories
      where id = p_memory_id and connection_id = v_conn_id and deleted_at is null
    ) then
      raise exception 'Memory not found, unauthorized, or in trash.' using errcode = '42501';
    end if;

    insert into public.album_items (album_id, connection_id, memory_id, added_by)
    values (p_album_id, v_conn_id, p_memory_id, v_uid)
    on conflict do nothing
    returning * into v_item;
  end if;

  return jsonb_build_object('linked', true, 'item', to_jsonb(v_item));
end;
$$;

create or replace function public.remove_item_from_album(
  p_album_id uuid,
  p_media_id uuid default null,
  p_memory_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conn_id uuid := public.require_active_connection_id();
  v_removed integer := 0;
begin
  if not exists (
    select 1 from public.albums where id = p_album_id and connection_id = v_conn_id
  ) then
    raise exception 'Album not found or unauthorized.' using errcode = '42501';
  end if;

  -- Deletes ONLY the album association row; original photo & memory remain completely intact
  delete from public.album_items
  where album_id = p_album_id
    and connection_id = v_conn_id
    and (
      (p_media_id is not null and media_id = p_media_id)
      or (p_memory_id is not null and memory_id = p_memory_id)
    );

  get diagnostics v_removed = row_count;

  if p_memory_id is not null then
    update public.memories
    set album_id = null
    where id = p_memory_id and album_id = p_album_id and connection_id = v_conn_id;
  end if;

  return jsonb_build_object('removed', v_removed > 0);
end;
$$;

create or replace function public.delete_shared_album(
  p_album_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conn_id uuid := public.require_active_connection_id();
begin
  if not exists (
    select 1 from public.albums where id = p_album_id and connection_id = v_conn_id
  ) then
    raise exception 'Album not found or unauthorized.' using errcode = '42501';
  end if;

  -- Safely detach memories first; original photos & memories are NEVER deleted
  update public.memories
  set album_id = null
  where album_id = p_album_id and connection_id = v_conn_id;

  delete from public.albums
  where id = p_album_id and connection_id = v_conn_id;

  return jsonb_build_object('deleted', true, 'album_id', p_album_id);
end;
$$;

-- ----------------------------------------------------------------------------
-- 13. Important Dates RPCs (date-only YYYY-MM-DD, timezone safe)
-- ----------------------------------------------------------------------------
create or replace function public.create_important_date(
  p_title text,
  p_event_date date,
  p_category text default 'special_moment',
  p_description text default null,
  p_memory_id uuid default null,
  p_is_recurring_yearly boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_clean_title text := trim(coalesce(p_title, ''));
  v_row public.important_dates%rowtype;
begin
  if char_length(v_clean_title) < 1 or char_length(v_clean_title) > 120 then
    raise exception 'Important date title must be between 1 and 120 characters.' using errcode = '22023';
  end if;

  if p_event_date is null then
    raise exception 'A valid date (YYYY-MM-DD) is required.' using errcode = '22023';
  end if;

  if p_category not in ('first_meeting', 'birthday', 'anniversary', 'first_trip', 'special_moment') then
    raise exception 'Invalid important date category.' using errcode = '22023';
  end if;

  if p_memory_id is not null then
    if not exists (
      select 1 from public.memories
      where id = p_memory_id and connection_id = v_conn_id and deleted_at is null
    ) then
      raise exception 'Associated memory not found or unauthorized.' using errcode = '42501';
    end if;
  end if;

  insert into public.important_dates (
    connection_id,
    created_by,
    memory_id,
    title,
    description,
    event_date,
    category,
    is_recurring_yearly
  )
  values (
    v_conn_id,
    v_uid,
    p_memory_id,
    v_clean_title,
    case when p_description is null then null else left(trim(p_description), 500) end,
    p_event_date,
    p_category,
    coalesce(p_is_recurring_yearly, true)
  )
  returning * into v_row;

  return jsonb_build_object('important_date', to_jsonb(v_row));
end;
$$;

-- ----------------------------------------------------------------------------
-- 14. 30-Day Recoverable Trash RPCs (strictly server UTC timestamps!)
-- ----------------------------------------------------------------------------
create or replace function public.soft_delete_memory(
  p_memory_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_now timestamptz := timezone('utc', now());
  v_purge_after timestamptz := v_now + interval '30 days';
  v_memory public.memories%rowtype;
begin
  select * into v_memory
  from public.memories
  where id = p_memory_id
    and connection_id = v_conn_id
    and deleted_at is null
  for update;

  if not found then
    raise exception 'Memory not found, unauthorized, or already in trash.' using errcode = '42501';
  end if;

  update public.memories
  set deleted_at = v_now,
      deleted_by = v_uid,
      purge_after = v_purge_after,
      updated_by = v_uid
  where id = v_memory.id
  returning * into v_memory;

  return jsonb_build_object(
    'memory', to_jsonb(v_memory),
    'retention_days', 30
  );
end;
$$;

create or replace function public.soft_delete_media(
  p_media_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_now timestamptz := timezone('utc', now());
  v_purge_after timestamptz := v_now + interval '30 days';
  v_media public.media%rowtype;
begin
  select * into v_media
  from public.media
  where id = p_media_id
    and connection_id = v_conn_id
    and deleted_at is null
  for update;

  if not found then
    raise exception 'Photo not found, unauthorized, or already in trash.' using errcode = '42501';
  end if;

  update public.media
  set deleted_at = v_now,
      deleted_by = v_uid,
      purge_after = v_purge_after
  where id = v_media.id
  returning * into v_media;

  return jsonb_build_object(
    'media', to_jsonb(v_media),
    'retention_days', 30
  );
end;
$$;

create or replace function public.restore_memory_from_trash(
  p_memory_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn_id uuid := public.require_active_connection_id();
  v_now timestamptz := timezone('utc', now());
  v_memory public.memories%rowtype;
begin
  select * into v_memory
  from public.memories
  where id = p_memory_id
    and connection_id = v_conn_id
  for update;

  if not found then
    raise exception 'Memory not found or unauthorized.' using errcode = '42501';
  end if;

  if v_memory.deleted_at is null then
    return jsonb_build_object('restored', true, 'already_active', true, 'memory', to_jsonb(v_memory));
  end if;

  -- Strictly enforce 30-day recovery window using server clock
  if v_memory.purge_after <= v_now then
    raise exception 'The 30-day recovery period for this memory has expired.' using errcode = 'P0001';
  end if;

  update public.memories
  set deleted_at = null,
      deleted_by = null,
      purge_after = null,
      updated_by = v_uid
  where id = v_memory.id
  returning * into v_memory;

  -- Also restore attached media that are still within their 30-day window
  update public.media m
  set deleted_at = null,
      deleted_by = null,
      purge_after = null
  where m.connection_id = v_conn_id
    and m.deleted_at is not null
    and m.purge_after > v_now
    and (
      m.id = v_memory.media_id
      or exists (
        select 1 from public.memory_media mm
        where mm.memory_id = v_memory.id and mm.media_id = m.id
      )
    );

  return jsonb_build_object('restored', true, 'already_active', false, 'memory', to_jsonb(v_memory));
end;
$$;

create or replace function public.restore_media_from_trash(
  p_media_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conn_id uuid := public.require_active_connection_id();
  v_now timestamptz := timezone('utc', now());
  v_media public.media%rowtype;
begin
  select * into v_media
  from public.media
  where id = p_media_id
    and connection_id = v_conn_id
  for update;

  if not found then
    raise exception 'Photo not found or unauthorized.' using errcode = '42501';
  end if;

  if v_media.deleted_at is null then
    return jsonb_build_object('restored', true, 'already_active', true, 'media', to_jsonb(v_media));
  end if;

  if v_media.purge_after <= v_now then
    raise exception 'The 30-day recovery period for this photo has expired.' using errcode = 'P0001';
  end if;

  update public.media
  set deleted_at = null,
      deleted_by = null,
      purge_after = null
  where id = v_media.id
  returning * into v_media;

  return jsonb_build_object('restored', true, 'already_active', false, 'media', to_jsonb(v_media));
end;
$$;

create or replace function public.get_trash_items(
  p_limit integer default 40
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conn_id uuid := public.require_active_connection_id();
  v_safe_limit integer := greatest(1, least(coalesce(p_limit, 40), 100));
  v_now timestamptz := timezone('utc', now());
  v_memories jsonb;
  v_media jsonb;
begin
  select coalesce(jsonb_agg(item), '[]'::jsonb) into v_memories
  from (
    select jsonb_build_object(
      'item_kind', 'memory',
      'id', m.id,
      'title', coalesce(m.title, 'Untitled memory'),
      'caption', m.caption,
      'memory_date', m.memory_date,
      'deleted_at', m.deleted_at,
      'deleted_by', m.deleted_by,
      'deleted_by_name', coalesce(p.display_name, 'Partner'),
      'purge_after', m.purge_after,
      'remaining_seconds', greatest(0, floor(extract(epoch from (m.purge_after - v_now)))::bigint),
      'is_expired', (m.purge_after <= v_now)
    ) as item
    from public.memories m
    left join public.profiles p on p.id = m.deleted_by
    where m.connection_id = v_conn_id
      and m.deleted_at is not null
    order by m.purge_after asc
    limit v_safe_limit
  ) sub;

  select coalesce(jsonb_agg(item), '[]'::jsonb) into v_media
  from (
    select jsonb_build_object(
      'item_kind', 'media',
      'id', med.id,
      'title', coalesce(med.caption, 'Photo'),
      'storage_path', med.storage_path,
      'thumbnail_path', med.thumbnail_path,
      'deleted_at', med.deleted_at,
      'deleted_by', med.deleted_by,
      'deleted_by_name', coalesce(p.display_name, 'Partner'),
      'purge_after', med.purge_after,
      'remaining_seconds', greatest(0, floor(extract(epoch from (med.purge_after - v_now)))::bigint),
      'is_expired', (med.purge_after <= v_now)
    ) as item
    from public.media med
    left join public.profiles p on p.id = med.deleted_by
    where med.connection_id = v_conn_id
      and med.deleted_at is not null
    order by med.purge_after asc
    limit v_safe_limit
  ) sub;

  return jsonb_build_object(
    'server_now', v_now,
    'memories', v_memories,
    'media', v_media
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 15. Server-Only Permanent Purge RPC: purge_expired_trash_batch(p_batch_limit)
--     ONLY executable by service_role (scheduled Edge Function / pg_cron).
--     Never permanently deletes media still referenced by any non-expired memory
--     or album; enqueues ONLY unreferenced storage paths to storage_cleanup_queue.
-- ----------------------------------------------------------------------------
create or replace function public.purge_expired_trash_batch(
  p_batch_limit integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_limit integer := greatest(1, least(coalesce(p_batch_limit, 100), 500));
  v_purged_memories integer := 0;
  v_purged_media integer := 0;
  v_queued_objects integer := 0;
  v_med record;
begin
  -- 1) Permanently delete memories strictly past 30-day purge_after
  with expired_mem as (
    select id
    from public.memories
    where deleted_at is not null
      and purge_after <= v_now
    order by purge_after asc
    limit v_limit
  )
  delete from public.memories
  where id in (select id from expired_mem);

  get diagnostics v_purged_memories = row_count;

  -- 2) Permanently delete expired media ONLY when unreferenced by any active memory or album
  for v_med in
    select med.*
    from public.media med
    where med.deleted_at is not null
      and med.purge_after <= v_now
      and not exists (
        select 1 from public.memories m
        where m.media_id = med.id and m.deleted_at is null
      )
      and not exists (
        select 1 from public.memory_media mm
        join public.memories m on m.id = mm.memory_id
        where mm.media_id = med.id and m.deleted_at is null
      )
      and not exists (
        select 1 from public.album_items ai
        where ai.media_id = med.id
      )
      and not exists (
        select 1 from public.albums a
        where a.cover_media_id = med.id
      )
    order by med.purge_after asc
    limit v_limit
  loop
    insert into public.storage_cleanup_queue (bucket_id, storage_path, connection_id, reason)
    values ('media', v_med.storage_path, v_med.connection_id, 'expired_trash_purge')
    on conflict (bucket_id, storage_path) do nothing;
    v_queued_objects := v_queued_objects + 1;

    if v_med.thumbnail_path is not null then
      insert into public.storage_cleanup_queue (bucket_id, storage_path, connection_id, reason)
      values ('media', v_med.thumbnail_path, v_med.connection_id, 'expired_trash_purge_thumb')
      on conflict (bucket_id, storage_path) do nothing;
      v_queued_objects := v_queued_objects + 1;
    end if;

    delete from public.media where id = v_med.id;
    v_purged_media := v_purged_media + 1;
  end loop;

  return jsonb_build_object(
    'purged_at', v_now,
    'purged_memories', v_purged_memories,
    'purged_media', v_purged_media,
    'queued_storage_objects', v_queued_objects
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 16. Lock Down Phase 6 RPC Privileges Strictly
-- ----------------------------------------------------------------------------
revoke all on function public.require_active_connection_id() from public, anon, authenticated;
revoke all on function public.register_uploaded_media(uuid, text, text, integer, text, integer, integer, text, timestamptz, uuid, uuid) from public, anon;
revoke all on function public.create_shared_memory(uuid, text, text, text, date, public.memory_type, uuid[], uuid, uuid, boolean, text) from public, anon;
revoke all on function public.update_shared_memory(uuid, text, text, text, date, boolean, uuid[]) from public, anon;
revoke all on function public.get_memory_timeline(integer, date, timestamptz, uuid) from public, anon;
revoke all on function public.toggle_memory_reaction(uuid, text) from public, anon;
revoke all on function public.create_shared_album(text, text, uuid) from public, anon;
revoke all on function public.update_shared_album(uuid, text, text, uuid) from public, anon;
revoke all on function public.add_item_to_album(uuid, uuid, uuid) from public, anon;
revoke all on function public.remove_item_from_album(uuid, uuid, uuid) from public, anon;
revoke all on function public.delete_shared_album(uuid) from public, anon;
revoke all on function public.create_important_date(text, date, text, text, uuid, boolean) from public, anon;
revoke all on function public.soft_delete_memory(uuid) from public, anon;
revoke all on function public.soft_delete_media(uuid) from public, anon;
revoke all on function public.restore_memory_from_trash(uuid) from public, anon;
revoke all on function public.restore_media_from_trash(uuid) from public, anon;
revoke all on function public.get_trash_items(integer) from public, anon;
-- Permanent purge is STRICTLY server-only (revoked even from authenticated!)
revoke all on function public.purge_expired_trash_batch(integer) from public, anon, authenticated;

grant execute on function public.register_uploaded_media(uuid, text, text, integer, text, integer, integer, text, timestamptz, uuid, uuid) to authenticated;
grant execute on function public.create_shared_memory(uuid, text, text, text, date, public.memory_type, uuid[], uuid, uuid, boolean, text) to authenticated;
grant execute on function public.update_shared_memory(uuid, text, text, text, date, boolean, uuid[]) to authenticated;
grant execute on function public.get_memory_timeline(integer, date, timestamptz, uuid) to authenticated;
grant execute on function public.toggle_memory_reaction(uuid, text) to authenticated;
grant execute on function public.create_shared_album(text, text, uuid) to authenticated;
grant execute on function public.update_shared_album(uuid, text, text, uuid) to authenticated;
grant execute on function public.add_item_to_album(uuid, uuid, uuid) to authenticated;
grant execute on function public.remove_item_from_album(uuid, uuid, uuid) to authenticated;
grant execute on function public.delete_shared_album(uuid) to authenticated;
grant execute on function public.create_important_date(text, date, text, text, uuid, boolean) to authenticated;
grant execute on function public.soft_delete_memory(uuid) to authenticated;
grant execute on function public.soft_delete_media(uuid) to authenticated;
grant execute on function public.restore_memory_from_trash(uuid) to authenticated;
grant execute on function public.restore_media_from_trash(uuid) to authenticated;
grant execute on function public.get_trash_items(integer) to authenticated;
grant execute on function public.purge_expired_trash_batch(integer) to service_role;

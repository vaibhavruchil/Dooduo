-- ============================================================================
-- Dooduo Phase 3 Migration 004: Doodle Studio Persistence, Stroke Validation,
-- Concurrent Shared Canvas RPCs, and Storage Hardening
-- Target: Supabase PostgreSQL 15+
-- Rules:
--   * Reuses existing canvas_sessions, canvas_strokes, doodles, doodle_assets
--   * NEVER weakens any Phase 1 or Phase 2 RLS policy
--   * Enforces private-canvas non-delivery & author-scoped undo on shared canvas
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend existing canvas_sessions for draft lifecycle (non-breaking)
-- ----------------------------------------------------------------------------
alter table public.canvas_sessions
  add column if not exists status text not null default 'draft'
    check (status in ('draft', 'completed')),
  add column if not exists preview_storage_path text;

create index if not exists idx_canvas_sessions_owner_updated
  on public.canvas_sessions (owner_id, updated_at desc);

create index if not exists idx_canvas_sessions_connection_updated
  on public.canvas_sessions (connection_id, updated_at desc)
  where (visibility = 'shared');

-- ----------------------------------------------------------------------------
-- 2. Author-scoped undo/redo UPDATE policy on canvas_strokes
--    (Authors may only toggle is_undone on their own strokes; never partner strokes)
-- ----------------------------------------------------------------------------
drop policy if exists "canvas_strokes_update_own_undo" on public.canvas_strokes;
create policy "canvas_strokes_update_own_undo"
  on public.canvas_strokes for update
  using (
    author_id = auth.uid()
    and exists (
      select 1 from public.canvas_sessions cs
      where cs.id = canvas_strokes.canvas_session_id
        and (
          (cs.visibility = 'private' and cs.owner_id = auth.uid())
          or (cs.visibility = 'shared' and public.is_active_connection_member(cs.connection_id))
        )
    )
  )
  with check (
    author_id = auth.uid()
  );

-- Allow uploader to update/delete their own draft preview assets in private doodles bucket
drop policy if exists "storage_doodles_owner_update" on storage.objects;
create policy "storage_doodles_owner_update"
  on storage.objects for update
  using (
    bucket_id = 'doodles'
    and auth.uid() is not null
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (
        public.is_active_connection_member(public.try_cast_uuid((storage.foldername(name))[1]))
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

drop policy if exists "storage_doodles_owner_delete" on storage.objects;
create policy "storage_doodles_owner_delete"
  on storage.objects for delete
  using (
    bucket_id = 'doodles'
    and auth.uid() is not null
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (
        public.is_active_connection_member(public.try_cast_uuid((storage.foldername(name))[1]))
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 3. RPC: append_canvas_strokes(p_canvas_session_id, p_strokes)
--    Validates membership/ownership, validates each stroke payload, locks the
--    session row for monotonic sequence assignment, and inserts idempotently
--    so concurrent edits on a shared canvas never overwrite each other.
-- ----------------------------------------------------------------------------
create or replace function public.append_canvas_strokes(
  p_canvas_session_id uuid,
  p_strokes jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.canvas_sessions%rowtype;
  v_next_seq bigint;
  v_stroke jsonb;
  v_op_id uuid;
  v_tool text;
  v_points jsonb;
  v_thickness numeric;
  v_opacity numeric;
  v_inserted integer := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_strokes is null or jsonb_typeof(p_strokes) <> 'array' then
    raise exception 'Strokes payload must be a JSON array.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_strokes) = 0 or jsonb_array_length(p_strokes) > 200 then
    raise exception 'Stroke batch must contain between 1 and 200 strokes.' using errcode = '22023';
  end if;

  -- Lock canvas_session row to serialize sequence numbering safely across concurrent editors
  select * into v_session
  from public.canvas_sessions
  where id = p_canvas_session_id
  for update;

  if not found then
    raise exception 'Canvas session not found.' using errcode = 'P0001';
  end if;

  if v_session.visibility = 'private' and v_session.owner_id <> v_uid then
    raise exception 'Private canvas access denied.' using errcode = '42501';
  end if;

  if v_session.visibility = 'shared'
     and not public.is_active_connection_member(v_session.connection_id) then
    raise exception 'Shared canvas access denied.' using errcode = '42501';
  end if;

  select coalesce(max(sequence_number), 0) into v_next_seq
  from public.canvas_strokes
  where canvas_session_id = p_canvas_session_id;

  for v_stroke in select * from jsonb_array_elements(p_strokes)
  loop
    v_op_id := public.try_cast_uuid(v_stroke->>'clientOperationId');
    v_tool := v_stroke->>'tool';
    v_points := v_stroke->'points';
    v_thickness := (v_stroke->>'thickness')::numeric;
    v_opacity := (v_stroke->>'opacity')::numeric;

    if v_op_id is null then
      raise exception 'Each stroke must include a valid UUID clientOperationId.' using errcode = '22023';
    end if;

    if v_tool not in ('pen', 'pencil', 'marker', 'eraser', 'sticker', 'text', 'image') then
      raise exception 'Unsupported drawing tool: %', coalesce(v_tool, 'null') using errcode = '22023';
    end if;

    if v_points is null or jsonb_typeof(v_points) <> 'array'
       or jsonb_array_length(v_points) < 1
       or jsonb_array_length(v_points) > 4000 then
      raise exception 'Stroke must contain between 1 and 4000 points.' using errcode = '22023';
    end if;

    if v_thickness is null or v_thickness <= 0 or v_thickness > 120 then
      raise exception 'Invalid stroke thickness.' using errcode = '22023';
    end if;

    if v_opacity is null or v_opacity <= 0 or v_opacity > 1 then
      raise exception 'Invalid stroke opacity.' using errcode = '22023';
    end if;

    v_next_seq := v_next_seq + 1;

    insert into public.canvas_strokes (
      canvas_session_id,
      author_id,
      client_operation_id,
      sequence_number,
      tool,
      payload,
      is_undone
    )
    values (
      p_canvas_session_id,
      v_uid,
      v_op_id,
      v_next_seq,
      v_tool,
      v_stroke,
      coalesce((v_stroke->>'isUndone')::boolean, false)
    )
    on conflict (canvas_session_id, client_operation_id) do nothing;

    if found then
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  update public.canvas_sessions
  set version = version + 1,
      last_edited_by = v_uid
  where id = p_canvas_session_id
  returning * into v_session;

  return jsonb_build_object(
    'canvas_session_id', v_session.id,
    'version', v_session.version,
    'inserted_count', v_inserted,
    'latest_sequence', v_next_seq
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC: set_stroke_undone(p_canvas_session_id, p_client_operation_id, p_is_undone)
--    Strictly enforces author ownership on undo/redo inside shared canvases.
-- ----------------------------------------------------------------------------
create or replace function public.set_stroke_undone(
  p_canvas_session_id uuid,
  p_client_operation_id uuid,
  p_is_undone boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.canvas_sessions%rowtype;
  v_updated_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_session
  from public.canvas_sessions
  where id = p_canvas_session_id
  for update;

  if not found then
    raise exception 'Canvas session not found.' using errcode = 'P0001';
  end if;

  if v_session.visibility = 'private' and v_session.owner_id <> v_uid then
    raise exception 'Private canvas access denied.' using errcode = '42501';
  end if;

  if v_session.visibility = 'shared'
     and not public.is_active_connection_member(v_session.connection_id) then
    raise exception 'Shared canvas access denied.' using errcode = '42501';
  end if;

  update public.canvas_strokes
  set is_undone = p_is_undone
  where canvas_session_id = p_canvas_session_id
    and client_operation_id = p_client_operation_id
    and author_id = v_uid
  returning id into v_updated_id;

  if v_updated_id is null then
    raise exception 'Stroke not found or belongs to another author.' using errcode = '42501';
  end if;

  update public.canvas_sessions
  set version = version + 1,
      last_edited_by = v_uid
  where id = p_canvas_session_id
  returning * into v_session;

  return jsonb_build_object(
    'stroke_id', v_updated_id,
    'is_undone', p_is_undone,
    'version', v_session.version
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC: save_completed_doodle_from_canvas(...)
--    Saves an immutable doodle record from a private or shared canvas.
--    Strictly blocks sending private drafts to a partner.
-- ----------------------------------------------------------------------------
create or replace function public.save_completed_doodle_from_canvas(
  p_canvas_session_id uuid,
  p_client_operation_id uuid,
  p_caption text default null,
  p_vector_payload jsonb default '{}'::jsonb,
  p_send_to_partner boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.canvas_sessions%rowtype;
  v_recipient_id uuid := null;
  v_doodle public.doodles%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_client_operation_id is null then
    raise exception 'client_operation_id is required for idempotent persistence.' using errcode = '22023';
  end if;

  select * into v_session
  from public.canvas_sessions
  where id = p_canvas_session_id
  for update;

  if not found then
    raise exception 'Canvas session not found.' using errcode = 'P0001';
  end if;

  if v_session.visibility = 'private' then
    if v_session.owner_id <> v_uid then
      raise exception 'Private canvas access denied.' using errcode = '42501';
    end if;
    if p_send_to_partner then
      raise exception 'Private drafts cannot be delivered to a partner. Switch to a shared canvas or explicitly share first.'
        using errcode = '42501';
    end if;
  else
    if not public.is_active_connection_member(v_session.connection_id) then
      raise exception 'Shared canvas access denied.' using errcode = '42501';
    end if;
    if p_send_to_partner then
      select cm.user_id into v_recipient_id
      from public.connection_members cm
      join public.connections c on c.id = cm.connection_id
      where cm.connection_id = v_session.connection_id
        and cm.is_active = true
        and cm.user_id <> v_uid
        and c.status = 'active'
      limit 1;

      if v_recipient_id is null then
        raise exception 'An active paired partner is required before sending a doodle.'
          using errcode = 'P0001';
      end if;
    end if;
  end if;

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
    sent_at
  )
  values (
    v_session.connection_id,
    v_session.id,
    v_uid,
    v_recipient_id,
    v_session.visibility,
    p_client_operation_id,
    case when p_caption is null then null else left(trim(p_caption), 280) end,
    coalesce(p_vector_payload, '{}'::jsonb),
    'pending',
    case when p_send_to_partner then timezone('utc', now()) else null end
  )
  on conflict (creator_id, client_operation_id) do update
    set updated_at = timezone('utc', now())
  returning * into v_doodle;

  update public.canvas_sessions
  set status = 'completed',
      last_edited_by = v_uid
  where id = v_session.id;

  return jsonb_build_object(
    'doodle', to_jsonb(v_doodle),
    'queued_for_delivery', p_send_to_partner
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Lock Down RPC Privileges (Authenticated Only)
-- ----------------------------------------------------------------------------
revoke all on function public.append_canvas_strokes(uuid, jsonb) from public, anon;
revoke all on function public.set_stroke_undone(uuid, uuid, boolean) from public, anon;
revoke all on function public.save_completed_doodle_from_canvas(uuid, uuid, text, jsonb, boolean) from public, anon;

grant execute on function public.append_canvas_strokes(uuid, jsonb) to authenticated;
grant execute on function public.set_stroke_undone(uuid, uuid, boolean) to authenticated;
grant execute on function public.save_completed_doodle_from_canvas(uuid, uuid, text, jsonb, boolean) to authenticated;

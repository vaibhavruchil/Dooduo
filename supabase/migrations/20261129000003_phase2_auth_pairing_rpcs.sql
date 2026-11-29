-- ============================================================================
-- Dooduo Phase 2 Migration 003: Auth & Pairing Security Hardening,
-- Server-Side Rate Limiting, and Atomic Pairing RPCs
-- Target: Supabase PostgreSQL 15+
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Safe UUID Parsing Helper (hardens Phase 1 storage RLS against cast errors)
-- ----------------------------------------------------------------------------
create or replace function public.try_cast_uuid(input_text text)
returns uuid
language plpgsql
immutable
as $$
begin
  if input_text is null or input_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return input_text::uuid;
end;
$$;

-- Upgrade Phase 1 storage policies to use try_cast_uuid and allow avatar replace/delete
drop policy if exists "storage_doodles_connection_access" on storage.objects;
create policy "storage_doodles_connection_access"
  on storage.objects for select
  using (
    bucket_id = 'doodles'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_active_connection_member(public.try_cast_uuid((storage.foldername(name))[1]))
    )
  );

drop policy if exists "storage_doodles_owner_upload" on storage.objects;
create policy "storage_doodles_owner_upload"
  on storage.objects for insert
  with check (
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

drop policy if exists "storage_media_connection_access" on storage.objects;
create policy "storage_media_connection_access"
  on storage.objects for select
  using (
    bucket_id = 'media'
    and public.is_active_connection_member(public.try_cast_uuid((storage.foldername(name))[1]))
  );

drop policy if exists "storage_media_member_upload" on storage.objects;
create policy "storage_media_member_upload"
  on storage.objects for insert
  with check (
    bucket_id = 'media'
    and public.is_active_connection_member(public.try_cast_uuid((storage.foldername(name))[1]))
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "storage_avatars_self_or_partner_read" on storage.objects;
create policy "storage_avatars_self_or_partner_read"
  on storage.objects for select
  using (
    bucket_id = 'avatars'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.shares_active_connection_with(public.try_cast_uuid((storage.foldername(name))[1]))
    )
  );

drop policy if exists "storage_avatars_self_write" on storage.objects;
create policy "storage_avatars_self_write"
  on storage.objects for insert
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "storage_avatars_self_update"
  on storage.objects for update
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "storage_avatars_self_delete"
  on storage.objects for delete
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- 2. Harden Connections & Prevent Duplicate Active Pending Invitations
-- ----------------------------------------------------------------------------
-- Block direct client tampering with connection status/paired_at/disconnected_by;
-- settings edits go through public.update_connection_settings().
drop policy if exists "connections_update_members" on public.connections;

-- Prevent a user from holding more than one pending outgoing invitation at once
create unique index if not exists idx_invitations_one_pending_per_inviter
  on public.invitations (inviter_id)
  where (status = 'pending');

-- ----------------------------------------------------------------------------
-- 3. Server-Side Sliding-Window Rate Limiting for Pairing Operations
--    (RLS enabled with ZERO direct client policies; accessed via RPCs only)
-- ----------------------------------------------------------------------------
create table if not exists public.pairing_rate_limits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('create_invite', 'lookup_invite', 'respond_invite')),
  attempted_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_pairing_rate_limits_lookup
  on public.pairing_rate_limits (user_id, action, attempted_at desc);

alter table public.pairing_rate_limits enable row level security;

create or replace function public.check_and_record_pairing_rate_limit(
  p_action text,
  p_max_attempts integer,
  p_window_seconds integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cutoff timestamptz := timezone('utc', now()) - make_interval(secs => p_window_seconds);
  v_recent_count integer;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  -- Prune expired entries for this user/action
  delete from public.pairing_rate_limits
  where user_id = v_uid
    and action = p_action
    and attempted_at < v_cutoff;

  select count(*) into v_recent_count
  from public.pairing_rate_limits
  where user_id = v_uid
    and action = p_action
    and attempted_at >= v_cutoff;

  if v_recent_count >= p_max_attempts then
    raise exception 'Too many pairing attempts. Please wait a few minutes before trying again.'
      using errcode = 'P0001';
  end if;

  insert into public.pairing_rate_limits (user_id, action)
  values (v_uid, p_action);
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Internal Helpers: Cryptographic Code Generator & Stale Expiry Cleanup
-- ----------------------------------------------------------------------------
create or replace function public.generate_pairing_code()
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  -- Crockford-style unambiguous uppercase alphabet (no 0/O/1/I)
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := gen_random_bytes(8);
  v_code text := '';
  v_idx integer;
begin
  for i in 0..7 loop
    v_idx := (get_byte(v_bytes, i) % length(v_alphabet)) + 1;
    v_code := v_code || substr(v_alphabet, v_idx, 1);
  end loop;
  return v_code;
end;
$$;

create or replace function public.expire_stale_invitations()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired_count integer := 0;
begin
  with expired as (
    update public.invitations
    set status = 'expired',
        responded_at = timezone('utc', now())
    where status = 'pending'
      and expires_at <= timezone('utc', now())
    returning connection_id
  ),
  orphan_connections as (
    update public.connections c
    set status = 'disconnected',
        disconnected_at = timezone('utc', now())
    where c.id in (select connection_id from expired)
      and c.status = 'pending'
      and (
        select count(*) from public.connection_members cm
        where cm.connection_id = c.id and cm.is_active = true
      ) <= 1
    returning c.id
  ),
  deactivated as (
    update public.connection_members cm
    set is_active = false,
        left_at = timezone('utc', now())
    where cm.connection_id in (select id from orphan_connections)
      and cm.is_active = true
  )
  select count(*) into v_expired_count from expired;

  return v_expired_count;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC: get_my_connection_state()
--    Returns caller's profile, active/pending connection, partner profile,
--    and pending outgoing invitation. Strictly scoped to auth.uid().
-- ----------------------------------------------------------------------------
create or replace function public.get_my_connection_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile jsonb;
  v_connection public.connections%rowtype;
  v_partner jsonb := null;
  v_pending_invite jsonb := null;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  perform public.expire_stale_invitations();

  select to_jsonb(p.*) into v_profile
  from public.profiles p
  where p.id = v_uid;

  select c.* into v_connection
  from public.connections c
  join public.connection_members cm on cm.connection_id = c.id
  where cm.user_id = v_uid
    and cm.is_active = true
    and c.status in ('pending', 'active')
  limit 1;

  if found then
    if v_connection.status = 'active' then
      select jsonb_build_object(
        'id', p.id,
        'display_name', p.display_name,
        'avatar_storage_path', p.avatar_storage_path,
        'bio', p.bio,
        'timezone', p.timezone
      ) into v_partner
      from public.connection_members cm
      join public.profiles p on p.id = cm.user_id
      where cm.connection_id = v_connection.id
        and cm.is_active = true
        and cm.user_id <> v_uid
      limit 1;
    end if;

    select jsonb_build_object(
      'id', i.id,
      'connection_id', i.connection_id,
      'pairing_code', i.pairing_code,
      'invite_token', i.invite_token,
      'status', i.status,
      'expires_at', i.expires_at,
      'created_at', i.created_at
    ) into v_pending_invite
    from public.invitations i
    where i.connection_id = v_connection.id
      and i.inviter_id = v_uid
      and i.status = 'pending'
      and i.expires_at > timezone('utc', now())
    limit 1;
  end if;

  return jsonb_build_object(
    'profile', v_profile,
    'connection', case when v_connection.id is not null then to_jsonb(v_connection) else null end,
    'partner', v_partner,
    'pending_invitation', v_pending_invite
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. RPC: create_pairing_invitation(p_expires_in_hours)
--    Rate-limited, prevents duplicate invitations and duplicate connections.
-- ----------------------------------------------------------------------------
create or replace function public.create_pairing_invitation(
  p_expires_in_hours integer default 48
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_hours integer := greatest(1, least(coalesce(p_expires_in_hours, 48), 168));
  v_profile public.profiles%rowtype;
  v_existing_conn public.connections%rowtype;
  v_existing_invite public.invitations%rowtype;
  v_new_conn_id uuid;
  v_code text;
  v_invite public.invitations%rowtype;
  v_attempts integer := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  perform public.check_and_record_pairing_rate_limit('create_invite', 5, 900);
  perform public.expire_stale_invitations();

  select * into v_profile from public.profiles where id = v_uid;
  if not found then
    raise exception 'Complete your profile setup before creating a pairing invitation.'
      using errcode = 'P0001';
  end if;

  -- Check if user already belongs to an active or pending connection
  select c.* into v_existing_conn
  from public.connections c
  join public.connection_members cm on cm.connection_id = c.id
  where cm.user_id = v_uid
    and cm.is_active = true
    and c.status in ('pending', 'active')
  for update of c;

  if found then
    if v_existing_conn.status = 'active' then
      raise exception 'You are already paired in an active Dooduo connection. Disconnect first to invite someone new.'
        using errcode = 'P0001';
    end if;

    -- Return existing active pending invitation to prevent duplicates
    select * into v_existing_invite
    from public.invitations
    where inviter_id = v_uid
      and connection_id = v_existing_conn.id
      and status = 'pending'
      and expires_at > timezone('utc', now())
    limit 1;

    if found then
      return jsonb_build_object(
        'reused', true,
        'invitation', to_jsonb(v_existing_invite)
      );
    end if;

    v_new_conn_id := v_existing_conn.id;
  else
    insert into public.connections (status, connection_timezone)
    values ('pending', coalesce(v_profile.timezone, 'UTC'))
    returning id into v_new_conn_id;

    insert into public.connection_members (connection_id, user_id, role, is_active)
    values (v_new_conn_id, v_uid, 'initiator', true);
  end if;

  -- Generate collision-free 8-char code
  loop
    v_attempts := v_attempts + 1;
    v_code := public.generate_pairing_code();
    begin
      insert into public.invitations (
        connection_id,
        inviter_id,
        pairing_code,
        status,
        expires_at
      )
      values (
        v_new_conn_id,
        v_uid,
        v_code,
        'pending',
        timezone('utc', now()) + make_interval(hours => v_hours)
      )
      returning * into v_invite;
      exit;
    exception when unique_violation then
      if v_attempts >= 5 then
        raise exception 'Could not allocate a unique pairing code. Please try again.'
          using errcode = 'P0001';
      end if;
    end;
  end loop;

  return jsonb_build_object(
    'reused', false,
    'invitation', to_jsonb(v_invite)
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC: preview_pairing_invitation(p_code_or_token)
--    Rate-limited safe preview without exposing unrelated connection data.
-- ----------------------------------------------------------------------------
create or replace function public.preview_pairing_invitation(
  p_code_or_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_raw text := trim(coalesce(p_code_or_token, ''));
  v_norm_code text := upper(regexp_replace(v_raw, '[^A-Za-z0-9]', '', 'g'));
  v_token uuid := public.try_cast_uuid(v_raw);
  v_invite public.invitations%rowtype;
  v_inviter_name text;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if char_length(v_raw) < 6 then
    raise exception 'Enter a valid pairing code or invitation link.' using errcode = 'P0001';
  end if;

  perform public.check_and_record_pairing_rate_limit('lookup_invite', 10, 900);
  perform public.expire_stale_invitations();

  select * into v_invite
  from public.invitations
  where (v_token is not null and invite_token = v_token)
     or (v_token is null and pairing_code = v_norm_code)
  limit 1;

  if not found then
    raise exception 'Invitation not found. Double-check the pairing code or link.'
      using errcode = 'P0001';
  end if;

  if v_invite.status <> 'pending' then
    raise exception 'This invitation is no longer available (status: %).', v_invite.status
      using errcode = 'P0001';
  end if;

  if v_invite.expires_at <= timezone('utc', now()) then
    perform public.expire_stale_invitations();
    raise exception 'This invitation has expired.' using errcode = 'P0001';
  end if;

  if v_invite.inviter_id = v_uid then
    raise exception 'You created this invitation. Share it with your partner to pair.'
      using errcode = 'P0001';
  end if;

  select display_name into v_inviter_name
  from public.profiles
  where id = v_invite.inviter_id;

  return jsonb_build_object(
    'invitation_id', v_invite.id,
    'inviter_display_name', coalesce(v_inviter_name, 'Your partner'),
    'expires_at', v_invite.expires_at,
    'status', v_invite.status
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC: accept_pairing_invitation(p_code_or_token)
--    Atomic, row-locked acceptance enforcing exact 2-member & 1-connection limits.
-- ----------------------------------------------------------------------------
create or replace function public.accept_pairing_invitation(
  p_code_or_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_raw text := trim(coalesce(p_code_or_token, ''));
  v_norm_code text := upper(regexp_replace(v_raw, '[^A-Za-z0-9]', '', 'g'));
  v_token uuid := public.try_cast_uuid(v_raw);
  v_invite public.invitations%rowtype;
  v_conn public.connections%rowtype;
  v_member_count integer;
  v_already_active boolean;
  v_has_profile boolean;
  v_partner jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  perform public.check_and_record_pairing_rate_limit('respond_invite', 10, 900);
  perform public.expire_stale_invitations();

  select exists(select 1 from public.profiles where id = v_uid) into v_has_profile;
  if not v_has_profile then
    raise exception 'Complete your profile setup before accepting an invitation.'
      using errcode = 'P0001';
  end if;

  -- Prevent user from holding multiple active connections
  select exists(
    select 1
    from public.connection_members cm
    join public.connections c on c.id = cm.connection_id
    where cm.user_id = v_uid
      and cm.is_active = true
      and c.status in ('pending', 'active')
  ) into v_already_active;

  if v_already_active then
    raise exception 'Your account already has an active or pending Dooduo connection. Revoke or disconnect it first.'
      using errcode = 'P0001';
  end if;

  -- Lock invitation row to prevent concurrent acceptance races
  select * into v_invite
  from public.invitations
  where (v_token is not null and invite_token = v_token)
     or (v_token is null and pairing_code = v_norm_code)
  for update;

  if not found then
    raise exception 'Invitation not found.' using errcode = 'P0001';
  end if;

  if v_invite.status <> 'pending' then
    raise exception 'This invitation has already been % and cannot be reused.', v_invite.status
      using errcode = 'P0001';
  end if;

  if v_invite.expires_at <= timezone('utc', now()) then
    update public.invitations
    set status = 'expired', responded_at = timezone('utc', now())
    where id = v_invite.id;
    raise exception 'This invitation has expired.' using errcode = 'P0001';
  end if;

  if v_invite.inviter_id = v_uid then
    raise exception 'You cannot accept your own pairing invitation.' using errcode = 'P0001';
  end if;

  -- Lock parent connection row and verify exact 2-member ceiling
  select * into v_conn
  from public.connections
  where id = v_invite.connection_id
  for update;

  if not found or v_conn.status <> 'pending' then
    raise exception 'This Dooduo space is no longer accepting a partner.' using errcode = 'P0001';
  end if;

  select count(*) into v_member_count
  from public.connection_members
  where connection_id = v_conn.id
    and is_active = true;

  if v_member_count <> 1 then
    raise exception 'This Dooduo space already has two members and cannot accept a third.'
      using errcode = 'P0001';
  end if;

  -- Pair both members atomically
  insert into public.connection_members (connection_id, user_id, role, is_active)
  values (v_conn.id, v_uid, 'partner', true);

  update public.connections
  set status = 'active',
      paired_at = timezone('utc', now())
  where id = v_conn.id
  returning * into v_conn;

  update public.invitations
  set status = 'accepted',
      invitee_id = v_uid,
      responded_at = timezone('utc', now())
  where id = v_invite.id;

  -- Initialize streak row for the newly paired connection
  insert into public.streaks (connection_id, current_streak, longest_streak)
  values (v_conn.id, 0, 0)
  on conflict (connection_id) do nothing;

  select jsonb_build_object(
    'id', p.id,
    'display_name', p.display_name,
    'avatar_storage_path', p.avatar_storage_path,
    'bio', p.bio,
    'timezone', p.timezone
  ) into v_partner
  from public.profiles p
  where p.id = v_invite.inviter_id;

  return jsonb_build_object(
    'connection', to_jsonb(v_conn),
    'partner', v_partner
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC: reject_pairing_invitation(p_code_or_token)
-- ----------------------------------------------------------------------------
create or replace function public.reject_pairing_invitation(
  p_code_or_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_raw text := trim(coalesce(p_code_or_token, ''));
  v_norm_code text := upper(regexp_replace(v_raw, '[^A-Za-z0-9]', '', 'g'));
  v_token uuid := public.try_cast_uuid(v_raw);
  v_invite public.invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  perform public.check_and_record_pairing_rate_limit('respond_invite', 10, 900);
  perform public.expire_stale_invitations();

  select * into v_invite
  from public.invitations
  where (v_token is not null and invite_token = v_token)
     or (v_token is null and pairing_code = v_norm_code)
  for update;

  if not found or v_invite.status <> 'pending' then
    raise exception 'Invitation is no longer pending.' using errcode = 'P0001';
  end if;

  if v_invite.inviter_id = v_uid then
    raise exception 'Use revoke to cancel your own invitation.' using errcode = 'P0001';
  end if;

  update public.invitations
  set status = 'rejected',
      invitee_id = v_uid,
      responded_at = timezone('utc', now())
  where id = v_invite.id;

  -- Close the single-member pending connection so inviter can generate a fresh invite later
  update public.connections
  set status = 'disconnected',
      disconnected_at = timezone('utc', now())
  where id = v_invite.connection_id
    and status = 'pending';

  update public.connection_members
  set is_active = false,
      left_at = timezone('utc', now())
  where connection_id = v_invite.connection_id
    and is_active = true;

  return jsonb_build_object('status', 'rejected', 'invitation_id', v_invite.id);
end;
$$;

-- ----------------------------------------------------------------------------
-- 10. RPC: revoke_pairing_invitation(p_invitation_id)
-- ----------------------------------------------------------------------------
create or replace function public.revoke_pairing_invitation(
  p_invitation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_invite
  from public.invitations
  where id = p_invitation_id
    and inviter_id = v_uid
    and status = 'pending'
  for update;

  if not found then
    raise exception 'Pending invitation not found for your account.' using errcode = 'P0001';
  end if;

  update public.invitations
  set status = 'revoked',
      responded_at = timezone('utc', now())
  where id = v_invite.id;

  update public.connections
  set status = 'disconnected',
      disconnected_at = timezone('utc', now()),
      disconnected_by = v_uid
  where id = v_invite.connection_id
    and status = 'pending';

  update public.connection_members
  set is_active = false,
      left_at = timezone('utc', now())
  where connection_id = v_invite.connection_id
    and is_active = true;

  return jsonb_build_object('status', 'revoked', 'invitation_id', v_invite.id);
end;
$$;

-- ----------------------------------------------------------------------------
-- 11. RPC: disconnect_active_connection()
--     Removes shared connection access cleanly for both members while
--     preserving personal profiles, private canvases, and private doodles.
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

  -- Mark connection disconnected and deactivate BOTH memberships
  -- (RLS immediately revokes access to shared rows while leaving private rows intact)
  update public.connections
  set status = 'disconnected',
      disconnected_at = timezone('utc', now()),
      disconnected_by = v_uid
  where id = v_conn.id;

  update public.connection_members
  set is_active = false,
      left_at = timezone('utc', now())
  where connection_id = v_conn.id
    and is_active = true;

  update public.invitations
  set status = 'revoked',
      responded_at = timezone('utc', now())
  where connection_id = v_conn.id
    and status = 'pending';

  return jsonb_build_object(
    'disconnected', true,
    'connection_id', v_conn.id,
    'disconnected_at', timezone('utc', now())
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 12. RPC: update_connection_settings(p_connection_timezone, p_anniversary_date)
-- ----------------------------------------------------------------------------
create or replace function public.update_connection_settings(
  p_connection_timezone text,
  p_anniversary_date date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_conn public.connections%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_connection_timezone is null or char_length(trim(p_connection_timezone)) not between 2 and 64 then
    raise exception 'Provide a valid IANA timezone identifier.' using errcode = 'P0001';
  end if;

  select c.* into v_conn
  from public.connections c
  join public.connection_members cm on cm.connection_id = c.id
  where cm.user_id = v_uid
    and cm.is_active = true
    and c.status = 'active'
  for update of c;

  if not found then
    raise exception 'Active two-person connection not found.' using errcode = 'P0001';
  end if;

  update public.connections
  set connection_timezone = trim(p_connection_timezone),
      anniversary_date = p_anniversary_date
  where id = v_conn.id
  returning * into v_conn;

  return to_jsonb(v_conn);
end;
$$;

-- ----------------------------------------------------------------------------
-- 13. Lock Down Function Execution Privileges (Authenticated Only)
-- ----------------------------------------------------------------------------
revoke all on function public.check_and_record_pairing_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke all on function public.generate_pairing_code() from public, anon, authenticated;
revoke all on function public.expire_stale_invitations() from public, anon, authenticated;

revoke all on function public.get_my_connection_state() from public, anon;
revoke all on function public.create_pairing_invitation(integer) from public, anon;
revoke all on function public.preview_pairing_invitation(text) from public, anon;
revoke all on function public.accept_pairing_invitation(text) from public, anon;
revoke all on function public.reject_pairing_invitation(text) from public, anon;
revoke all on function public.revoke_pairing_invitation(uuid) from public, anon;
revoke all on function public.disconnect_active_connection() from public, anon;
revoke all on function public.update_connection_settings(text, date) from public, anon;

grant execute on function public.get_my_connection_state() to authenticated;
grant execute on function public.create_pairing_invitation(integer) to authenticated;
grant execute on function public.preview_pairing_invitation(text) to authenticated;
grant execute on function public.accept_pairing_invitation(text) to authenticated;
grant execute on function public.reject_pairing_invitation(text) to authenticated;
grant execute on function public.revoke_pairing_invitation(uuid) to authenticated;
grant execute on function public.disconnect_active_connection() to authenticated;
grant execute on function public.update_connection_settings(text, date) to authenticated;

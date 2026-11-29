-- ============================================================================
-- Dooduo Phase 1 Migration 002: Row Level Security (RLS) & Private Storage
-- Guarantees:
--   * Zero public/unauthenticated reads of private connection data
--   * Users only access their own private records and active connection records
--   * Private canvases & private doodles are strictly creator-only
--   * Shared memories authorize both active members for create/edit/trash/restore
--   * Storage buckets (doodles, media, avatars) are private with scoped paths
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Security-Definer Membership Helpers
-- ----------------------------------------------------------------------------
create or replace function public.is_active_connection_member(target_connection_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.connection_members cm
    join public.connections c on c.id = cm.connection_id
    where cm.connection_id = target_connection_id
      and cm.user_id = auth.uid()
      and cm.is_active = true
      and c.status in ('pending', 'active')
  );
$$;

create or replace function public.shares_active_connection_with(other_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.connection_members m1
    join public.connection_members m2
      on m1.connection_id = m2.connection_id
    where m1.user_id = auth.uid()
      and m2.user_id = other_user_id
      and m1.is_active = true
      and m2.is_active = true
  );
$$;

-- ----------------------------------------------------------------------------
-- Enable RLS on ALL 20 Tables
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.connections enable row level security;
alter table public.connection_members enable row level security;
alter table public.invitations enable row level security;
alter table public.canvas_sessions enable row level security;
alter table public.canvas_strokes enable row level security;
alter table public.doodles enable row level security;
alter table public.doodle_assets enable row level security;
alter table public.media enable row level security;
alter table public.albums enable row level security;
alter table public.memories enable row level security;
alter table public.reactions enable row level security;
alter table public.activities enable row level security;
alter table public.streaks enable row level security;
alter table public.daily_prompts enable row level security;
alter table public.prompt_responses enable row level security;
alter table public.notifications enable row level security;
alter table public.widget_state enable row level security;
alter table public.device_tokens enable row level security;
alter table public.scheduled_surprises enable row level security;

-- ----------------------------------------------------------------------------
-- 1. profiles
-- ----------------------------------------------------------------------------
create policy "profiles_select_self_or_partner"
  on public.profiles for select
  using (id = auth.uid() or public.shares_active_connection_with(id));

create policy "profiles_insert_self"
  on public.profiles for insert
  with check (id = auth.uid());

create policy "profiles_update_self"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

-- ----------------------------------------------------------------------------
-- 2. connections & 3. connection_members
-- ----------------------------------------------------------------------------
create policy "connections_select_members"
  on public.connections for select
  using (public.is_active_connection_member(id));

create policy "connections_update_members"
  on public.connections for update
  using (public.is_active_connection_member(id))
  with check (public.is_active_connection_member(id));

create policy "connection_members_select_own_connection"
  on public.connection_members for select
  using (public.is_active_connection_member(connection_id));

-- Pairing creation, acceptance, and disconnection run via verified RPC / Edge Functions
-- to enforce atomic two-person limits and invitation validation on the backend.

-- ----------------------------------------------------------------------------
-- 4. invitations (inviter can read/revoke their own; invitee validates via RPC)
-- ----------------------------------------------------------------------------
create policy "invitations_select_inviter_or_invitee"
  on public.invitations for select
  using (inviter_id = auth.uid() or invitee_id = auth.uid());

create policy "invitations_update_inviter_revoke"
  on public.invitations for update
  using (inviter_id = auth.uid() and status = 'pending')
  with check (inviter_id = auth.uid() and status = 'revoked');

-- ----------------------------------------------------------------------------
-- 5. canvas_sessions & 6. canvas_strokes
-- ----------------------------------------------------------------------------
create policy "canvas_sessions_select_private_or_shared"
  on public.canvas_sessions for select
  using (
    (visibility = 'private' and owner_id = auth.uid())
    or (visibility = 'shared' and public.is_active_connection_member(connection_id))
  );

create policy "canvas_sessions_insert_authorized"
  on public.canvas_sessions for insert
  with check (
    owner_id = auth.uid()
    and (
      visibility = 'private'
      or (visibility = 'shared' and public.is_active_connection_member(connection_id))
    )
  );

create policy "canvas_sessions_update_authorized"
  on public.canvas_sessions for update
  using (
    (visibility = 'private' and owner_id = auth.uid())
    or (visibility = 'shared' and public.is_active_connection_member(connection_id))
  );

create policy "canvas_sessions_delete_owner"
  on public.canvas_sessions for delete
  using (owner_id = auth.uid());

create policy "canvas_strokes_select_via_session"
  on public.canvas_strokes for select
  using (
    exists (
      select 1 from public.canvas_sessions cs
      where cs.id = canvas_strokes.canvas_session_id
        and (
          (cs.visibility = 'private' and cs.owner_id = auth.uid())
          or (cs.visibility = 'shared' and public.is_active_connection_member(cs.connection_id))
        )
    )
  );

create policy "canvas_strokes_insert_via_session"
  on public.canvas_strokes for insert
  with check (
    author_id = auth.uid()
    and exists (
      select 1 from public.canvas_sessions cs
      where cs.id = canvas_strokes.canvas_session_id
        and (
          (cs.visibility = 'private' and cs.owner_id = auth.uid())
          or (cs.visibility = 'shared' and public.is_active_connection_member(cs.connection_id))
        )
    )
  );

-- ----------------------------------------------------------------------------
-- 7. doodles & 8. doodle_assets
-- ----------------------------------------------------------------------------
create policy "doodles_select_private_or_shared"
  on public.doodles for select
  using (
    (visibility = 'private' and creator_id = auth.uid())
    or (visibility = 'shared' and public.is_active_connection_member(connection_id))
  );

create policy "doodles_insert_creator"
  on public.doodles for insert
  with check (
    creator_id = auth.uid()
    and (
      visibility = 'private'
      or (visibility = 'shared' and public.is_active_connection_member(connection_id))
    )
  );

create policy "doodles_update_recipient_viewed_or_creator"
  on public.doodles for update
  using (
    creator_id = auth.uid()
    or (recipient_id = auth.uid() and public.is_active_connection_member(connection_id))
  );

create policy "doodle_assets_select_via_doodle"
  on public.doodle_assets for select
  using (
    exists (
      select 1 from public.doodles d
      where d.id = doodle_assets.doodle_id
        and (
          (d.visibility = 'private' and d.creator_id = auth.uid())
          or (d.visibility = 'shared' and public.is_active_connection_member(d.connection_id))
        )
    )
  );

create policy "doodle_assets_insert_via_creator"
  on public.doodle_assets for insert
  with check (
    exists (
      select 1 from public.doodles d
      where d.id = doodle_assets.doodle_id
        and d.creator_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 9. media, 10. albums, 11. memories, 12. reactions
-- ----------------------------------------------------------------------------
create policy "media_connection_members_all"
  on public.media for all
  using (public.is_active_connection_member(connection_id))
  with check (uploader_id = auth.uid() and public.is_active_connection_member(connection_id));

create policy "albums_connection_members_all"
  on public.albums for all
  using (public.is_active_connection_member(connection_id))
  with check (public.is_active_connection_member(connection_id));

create policy "memories_connection_members_select"
  on public.memories for select
  using (public.is_active_connection_member(connection_id));

create policy "memories_connection_members_insert"
  on public.memories for insert
  with check (created_by = auth.uid() and public.is_active_connection_member(connection_id));

create policy "memories_connection_members_update"
  on public.memories for update
  using (public.is_active_connection_member(connection_id))
  with check (public.is_active_connection_member(connection_id));

-- Permanent delete allowed ONLY if already in recoverable trash
create policy "memories_connection_members_permanent_delete_from_trash"
  on public.memories for delete
  using (
    public.is_active_connection_member(connection_id)
    and deleted_at is not null
  );

create policy "reactions_connection_members_select"
  on public.reactions for select
  using (public.is_active_connection_member(connection_id));

create policy "reactions_connection_members_insert"
  on public.reactions for insert
  with check (user_id = auth.uid() and public.is_active_connection_member(connection_id));

create policy "reactions_delete_own"
  on public.reactions for delete
  using (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 13. activities, 14. streaks, 15. daily_prompts, 16. prompt_responses
-- ----------------------------------------------------------------------------
create policy "activities_connection_members_select"
  on public.activities for select
  using (public.is_active_connection_member(connection_id));

create policy "streaks_connection_members_select"
  on public.streaks for select
  using (public.is_active_connection_member(connection_id));

-- Streaks & activities are written exclusively by server-side triggers / Edge Functions

create policy "daily_prompts_authenticated_read"
  on public.daily_prompts for select
  using (auth.uid() is not null);

create policy "prompt_responses_connection_members_select"
  on public.prompt_responses for select
  using (public.is_active_connection_member(connection_id));

create policy "prompt_responses_insert_self"
  on public.prompt_responses for insert
  with check (responder_id = auth.uid() and public.is_active_connection_member(connection_id));

create policy "prompt_responses_update_self"
  on public.prompt_responses for update
  using (responder_id = auth.uid() and public.is_active_connection_member(connection_id));

-- ----------------------------------------------------------------------------
-- 17. notifications, 18. widget_state, 19. device_tokens, 20. scheduled_surprises
-- ----------------------------------------------------------------------------
create policy "notifications_select_recipient"
  on public.notifications for select
  using (recipient_id = auth.uid());

create policy "notifications_update_recipient_read"
  on public.notifications for update
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

create policy "widget_state_select_recipient"
  on public.widget_state for select
  using (recipient_id = auth.uid() and public.is_active_connection_member(connection_id));

create policy "device_tokens_manage_own"
  on public.device_tokens for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "scheduled_surprises_select_creator_or_revealed_recipient"
  on public.scheduled_surprises for select
  using (
    creator_id = auth.uid()
    or (
      recipient_id = auth.uid()
      and public.is_active_connection_member(connection_id)
      and reveal_at <= timezone('utc', now())
    )
  );

create policy "scheduled_surprises_insert_creator"
  on public.scheduled_surprises for insert
  with check (creator_id = auth.uid() and public.is_active_connection_member(connection_id));

-- ----------------------------------------------------------------------------
-- Private Storage Buckets (signed URLs only; never public)
-- Path convention: {connection_id}/{user_id}/{asset_id}.{ext}
--                  or avatars/{user_id}/{file}.{ext}
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('doodles', 'doodles', false, 15728640, array['image/png', 'image/webp', 'image/jpeg']),
  ('media', 'media', false, 52428800, array['image/png', 'image/webp', 'image/jpeg', 'image/heic']),
  ('avatars', 'avatars', false, 5242880, array['image/png', 'image/webp', 'image/jpeg'])
on conflict (id) do nothing;

create policy "storage_doodles_connection_access"
  on storage.objects for select
  using (
    bucket_id = 'doodles'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_active_connection_member(((storage.foldername(name))[1])::uuid)
    )
  );

create policy "storage_doodles_owner_upload"
  on storage.objects for insert
  with check (
    bucket_id = 'doodles'
    and auth.uid() is not null
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (
        public.is_active_connection_member(((storage.foldername(name))[1])::uuid)
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

create policy "storage_media_connection_access"
  on storage.objects for select
  using (
    bucket_id = 'media'
    and public.is_active_connection_member(((storage.foldername(name))[1])::uuid)
  );

create policy "storage_media_member_upload"
  on storage.objects for insert
  with check (
    bucket_id = 'media'
    and public.is_active_connection_member(((storage.foldername(name))[1])::uuid)
    and (storage.foldername(name))[2] = auth.uid()::text
  );

create policy "storage_avatars_self_or_partner_read"
  on storage.objects for select
  using (
    bucket_id = 'avatars'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.shares_active_connection_with(((storage.foldername(name))[1])::uuid)
    )
  );

create policy "storage_avatars_self_write"
  on storage.objects for insert
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

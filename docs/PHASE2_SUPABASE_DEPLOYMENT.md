# Dooduo Phase 2 — Supabase Configuration & Two-Account Verification Guide

## 1. Apply Database Migrations (001 → 003)

Run against your linked Supabase project:

```bash
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

This applies:
1. `20261129000001_initial_schema.sql` — 20 normalized domain tables + `enforce_max_two_members` trigger + single-active-connection partial unique index.
2. `20261129000002_rls_policies.sql` — RLS across all tables and private storage buckets (`doodles`, `media`, `avatars`).
3. `20261129000003_phase2_auth_pairing_rpcs.sql` — Safe UUID storage casts (`try_cast_uuid`), avatar UPDATE/DELETE policies, removal of direct client `connections` updates, `idx_invitations_one_pending_per_inviter`, server-side `pairing_rate_limits`, and 8 `SECURITY DEFINER` pairing RPCs (`get_my_connection_state`, `create_pairing_invitation`, `preview_pairing_invitation`, `accept_pairing_invitation`, `reject_pairing_invitation`, `revoke_pairing_invitation`, `disconnect_active_connection`, `update_connection_settings`).

## 2. Configure Supabase Auth Dashboard

In **Supabase Dashboard → Authentication → URL Configuration**:
- **Site URL**: `http://localhost:3000` (local dev) or your production domain.
- **Additional Redirect URLs**:
  - `http://localhost:3000/*`
  - `dooduo://*` (for native iOS/Android Expo dev builds)
- **Email Provider**: Enable **Confirm email** so new sign-ups land on the Email Verification screen before pairing.
- **SMTP / Rate Limits**: Configure custom SMTP before production launch to avoid Supabase's default 4-emails/hour cap.

## 3. Configure Environment Files

- **Web workbench (`.env.local`)**:
  - `VITE_SUPABASE_URL="https://YOUR_PROJECT_REF.supabase.co"`
  - `VITE_SUPABASE_ANON_KEY="YOUR_SUPABASE_ANON_KEY"`
- **Expo mobile (`mobile/.env`)**:
  - `EXPO_PUBLIC_SUPABASE_URL="https://YOUR_PROJECT_REF.supabase.co"`
  - `EXPO_PUBLIC_SUPABASE_ANON_KEY="YOUR_SUPABASE_ANON_KEY"`
- Never place `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` or `mobile/.env`.

## 4. Live Two-Account Acceptance Checklist (on your Supabase Project)

1. Open two separate browser profiles (or two devices): **User A** and **User B** (+ **User C**).
2. Register and verify emails for User A, User B, and User C; complete Profile Setup + upload an avatar for each.
3. As **User A**, open **Create Invite** → generate pairing code (`create_pairing_invitation`). Re-clicking returns the same pending invite (no duplicates).
4. As **User B**, paste the code or open `/?invite=<token>` → verify inviter name → click **Accept & pair**.
5. Confirm both User A and User B see the exact same active `connection_id` and partner details.
6. As **User C**, attempt to preview/accept the same code → rejected (`already been accepted`) and querying `connections` returns 0 rows via RLS.
7. As **User A**, click **Disconnect from partner** → confirm shared access is revoked immediately while User A and User B retain their profiles and private canvases.

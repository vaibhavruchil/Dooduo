import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PairingStateMachine } from './pairingEngine';
import {
  formatPairingCode,
  parsePairingInput,
  validateAvatarFile,
  validateDisplayName,
  validateEmail,
  validatePassword,
} from './validation';

const BASE_TIME = Date.parse('2026-11-29T10:00:00Z');

test('input validation enforces email, password, display name, avatar, and pairing link rules', () => {
  assert.equal(validateEmail('bad-email').valid, false);
  assert.equal(validateEmail('alex@example.com').valid, true);

  assert.equal(validatePassword('short1').valid, false);
  assert.equal(validatePassword('onlyletterslong').valid, false);
  assert.equal(validatePassword('ValidPass123').valid, true);

  assert.equal(validateDisplayName('   ').valid, false);
  assert.equal(validateDisplayName('Maya').valid, true);

  assert.equal(validateAvatarFile({ type: 'image/svg+xml', size: 1000 }).valid, false);
  assert.equal(validateAvatarFile({ type: 'image/png', size: 6 * 1024 * 1024 }).valid, false);
  assert.equal(validateAvatarFile({ type: 'image/webp', size: 420_000 }).valid, true);

  assert.equal(formatPairingCode('abcd2345'), 'ABCD-2345');

  const fromLink = parsePairingInput(
    'https://dooduo.app/?invite=11111111-2222-4333-8444-555555555555'
  );
  assert.equal(fromLink.valid, true);
  assert.equal(fromLink.kind, 'token');
  assert.equal(fromLink.normalized, '11111111-2222-4333-8444-555555555555');

  const fromDeepLink = parsePairingInput(
    'dooduo://invite/11111111-2222-4333-8444-555555555555'
  );
  assert.equal(fromDeepLink.valid, true);
  assert.equal(fromDeepLink.kind, 'token');

  const fromCode = parsePairingInput('ab7k-9m2p');
  assert.equal(fromCode.valid, true);
  assert.equal(fromCode.kind, 'code');
  assert.equal(fromCode.normalized, 'AB7K9M2P');
});

test('two-account pairing flow: User A invites User B, both share connection, User C & duplicates blocked', () => {
  const db = new PairingStateMachine();
  db.registerProfile({ id: 'user-a', displayName: 'User A', timezone: 'America/Los_Angeles' });
  db.registerProfile({ id: 'user-b', displayName: 'User B', timezone: 'America/Los_Angeles' });
  db.registerProfile({ id: 'user-c', displayName: 'User C', timezone: 'UTC' });

  // User A creates an invitation
  const firstInvite = db.createInvitation('user-a', BASE_TIME);
  assert.equal(firstInvite.reused, false);

  // Calling create again reuses the existing pending invite (prevents duplicate invitations)
  const secondInvite = db.createInvitation('user-a', BASE_TIME + 10_000);
  assert.equal(secondInvite.reused, true);
  assert.equal(secondInvite.invitation.id, firstInvite.invitation.id);

  // User A cannot accept their own invitation
  assert.throws(
    () => db.acceptInvitation('user-a', firstInvite.invitation.pairingCode, BASE_TIME + 20_000),
    /already has an active or pending|cannot accept your own/i
  );

  // User B previews and accepts via invite link token
  const preview = db.previewInvitation('user-b', firstInvite.invitation.inviteToken, BASE_TIME + 30_000);
  assert.equal(preview.inviterDisplayName, 'User A');

  const activeConn = db.acceptInvitation('user-b', firstInvite.invitation.inviteToken, BASE_TIME + 40_000);
  assert.equal(activeConn.status, 'active');

  // Both User A and User B see the exact same active connection
  assert.equal(db.readConnectionAs('user-a', activeConn.id)?.id, activeConn.id);
  assert.equal(db.readConnectionAs('user-b', activeConn.id)?.id, activeConn.id);

  // Unauthorized User C cannot access connection information
  assert.equal(db.readConnectionAs('user-c', activeConn.id), null);

  // Reused invitation fails when User C attempts to join
  assert.throws(
    () => db.acceptInvitation('user-c', firstInvite.invitation.pairingCode, BASE_TIME + 50_000),
    /already been accepted|cannot be reused/i
  );

  // Neither User A nor User B can create a second active connection
  assert.throws(
    () => db.createInvitation('user-a', BASE_TIME + 60_000),
    /already paired/i
  );
  assert.throws(
    () => db.createInvitation('user-b', BASE_TIME + 60_000),
    /already paired/i
  );
});

test('expired and rejected invitations fail cleanly and release inviter to create a fresh invite', () => {
  const db = new PairingStateMachine();
  db.registerProfile({ id: 'user-a', displayName: 'User A', timezone: 'UTC' });
  db.registerProfile({ id: 'user-b', displayName: 'User B', timezone: 'UTC' });

  const expInvite = db.createInvitation('user-a', BASE_TIME, 2);
  const threeHoursLater = BASE_TIME + 3 * 3600_000;

  assert.throws(
    () => db.acceptInvitation('user-b', expInvite.invitation.pairingCode, threeHoursLater),
    /expired|no longer available/i
  );

  // After expiry, User A can create a new invitation and User B can reject it
  const fresh = db.createInvitation('user-a', threeHoursLater + 60_000, 24);
  assert.equal(fresh.reused, false);
  db.rejectInvitation('user-b', fresh.invitation.pairingCode, threeHoursLater + 120_000);

  assert.throws(
    () => db.acceptInvitation('user-b', fresh.invitation.pairingCode, threeHoursLater + 180_000),
    /rejected|cannot be reused/i
  );
});

test('disconnecting revokes access to shared content while keeping unrelated personal content intact', () => {
  const db = new PairingStateMachine();
  db.registerProfile({ id: 'user-a', displayName: 'User A', timezone: 'UTC' });
  db.registerProfile({ id: 'user-b', displayName: 'User B', timezone: 'UTC' });

  const { invitation } = db.createInvitation('user-a', BASE_TIME);
  const conn = db.acceptInvitation('user-b', invitation.pairingCode, BASE_TIME + 1000);

  db.addContent({ id: 'priv-a', ownerId: 'user-a', connectionId: null, visibility: 'private' });
  db.addContent({ id: 'priv-b', ownerId: 'user-b', connectionId: null, visibility: 'private' });
  db.addContent({ id: 'shared-1', ownerId: 'user-a', connectionId: conn.id, visibility: 'shared' });

  assert.deepEqual(
    db.readAccessibleContentAs('user-a').map((x) => x.id).sort(),
    ['priv-a', 'shared-1']
  );
  assert.deepEqual(
    db.readAccessibleContentAs('user-b').map((x) => x.id).sort(),
    ['priv-b', 'shared-1']
  );

  db.disconnect('user-a', BASE_TIME + 5000);

  assert.equal(db.readConnectionAs('user-a', conn.id), null);
  assert.equal(db.readConnectionAs('user-b', conn.id), null);

  // Shared content is no longer accessible, while personal private content remains intact
  assert.deepEqual(
    db.readAccessibleContentAs('user-a').map((x) => x.id),
    ['priv-a']
  );
  assert.deepEqual(
    db.readAccessibleContentAs('user-b').map((x) => x.id),
    ['priv-b']
  );
});

test('rate limiting blocks brute-force pairing code lookup attempts inside sliding window', () => {
  const db = new PairingStateMachine();
  db.registerProfile({ id: 'user-a', displayName: 'User A', timezone: 'UTC' });
  db.registerProfile({ id: 'attacker', displayName: 'Attacker', timezone: 'UTC' });

  db.createInvitation('user-a', BASE_TIME);

  for (let i = 0; i < 10; i++) {
    assert.throws(
      () => db.previewInvitation('attacker', `BADCODE${i}`, BASE_TIME + i * 1000),
      /not found/i
    );
  }

  // 11th attempt within 15 minutes hits server-side rate limit
  assert.throws(
    () => db.previewInvitation('attacker', 'BADCODE99', BASE_TIME + 15_000),
    /Too many pairing attempts/i
  );
});

test('SQL migrations enforce RLS on all 21 tables, safe UUID storage checks, rate limits, and SECURITY DEFINER RPCs', () => {
  const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');
  const m1 = fs.readFileSync(path.join(migrationsDir, '20261129000001_initial_schema.sql'), 'utf8');
  const m2 = fs.readFileSync(path.join(migrationsDir, '20261129000002_rls_policies.sql'), 'utf8');
  const m3 = fs.readFileSync(path.join(migrationsDir, '20261129000003_phase2_auth_pairing_rpcs.sql'), 'utf8');
  const allSql = `${m1}\n${m2}\n${m3}`;

  const expectedTables = [
    'profiles',
    'connections',
    'connection_members',
    'invitations',
    'canvas_sessions',
    'canvas_strokes',
    'doodles',
    'doodle_assets',
    'media',
    'albums',
    'memories',
    'reactions',
    'activities',
    'streaks',
    'daily_prompts',
    'prompt_responses',
    'notifications',
    'widget_state',
    'device_tokens',
    'scheduled_surprises',
    'pairing_rate_limits',
  ];

  for (const tbl of expectedTables) {
    assert.match(
      allSql,
      new RegExp(`alter table public\\.${tbl} enable row level security;`, 'i'),
      `Missing RLS enable statement for table ${tbl}`
    );
  }

  // Verify Phase 2 hardening & security controls
  assert.match(m3, /create or replace function public\.try_cast_uuid/i);
  assert.match(m3, /drop policy if exists "connections_update_members"/i);
  assert.match(m3, /idx_invitations_one_pending_per_inviter/i);
  assert.match(m3, /check_and_record_pairing_rate_limit/i);
  assert.match(m3, /create or replace function public\.accept_pairing_invitation[\s\S]*security definer[\s\S]*set search_path = public[\s\S]*for update/i);
  assert.match(m3, /revoke all on function public\.accept_pairing_invitation\(text\) from public, anon;/i);
  assert.match(m3, /grant execute on function public\.accept_pairing_invitation\(text\) to authenticated;/i);
});

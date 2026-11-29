import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSoftDeleteState,
  canAcceptInvitation,
  canPermanentlyDelete,
  canRecoverFromTrash,
  computeRetryBackoffMs,
  enqueueIdempotentOperation,
  evaluateSharedStreak,
  isDeliveredToPartner,
} from './domainRules';
import { validatePublicEnv } from './env';

test('connection pairing enforces strictly two members and one active connection per user', () => {
  const valid = canAcceptInvitation({
    candidateUserId: 'user-b',
    candidateHasActiveConnection: false,
    connection: { connectionId: 'conn-1', activeMemberIds: ['user-a'] },
    invitationStatus: 'pending',
    inviterId: 'user-a',
    expiresAtIso: '2026-12-01T00:00:00Z',
    nowIso: '2026-11-29T00:00:00Z',
  });
  assert.equal(valid.allowed, true);

  // Rejects a 3rd member
  const thirdMember = canAcceptInvitation({
    candidateUserId: 'user-c',
    candidateHasActiveConnection: false,
    connection: { connectionId: 'conn-1', activeMemberIds: ['user-a', 'user-b'] },
    invitationStatus: 'pending',
    inviterId: 'user-a',
    expiresAtIso: '2026-12-01T00:00:00Z',
    nowIso: '2026-11-29T00:00:00Z',
  });
  assert.equal(thirdMember.allowed, false);

  // Rejects duplicate active connection for candidate
  const duplicateActive = canAcceptInvitation({
    candidateUserId: 'user-b',
    candidateHasActiveConnection: true,
    connection: { connectionId: 'conn-2', activeMemberIds: ['user-a'] },
    invitationStatus: 'pending',
    inviterId: 'user-a',
    expiresAtIso: '2026-12-01T00:00:00Z',
    nowIso: '2026-11-29T00:00:00Z',
  });
  assert.equal(duplicateActive.allowed, false);

  // Rejects expired invitation
  const expired = canAcceptInvitation({
    candidateUserId: 'user-b',
    candidateHasActiveConnection: false,
    connection: { connectionId: 'conn-1', activeMemberIds: ['user-a'] },
    invitationStatus: 'pending',
    inviterId: 'user-a',
    expiresAtIso: '2026-11-28T00:00:00Z',
    nowIso: '2026-11-29T00:00:00Z',
  });
  assert.equal(expired.allowed, false);
});

test('shared memories require recoverable trash before permanent deletion', () => {
  const activeMemory = { deletedAt: null, deletedBy: null, purgeAfter: null };
  assert.equal(canPermanentlyDelete(activeMemory, true, '2026-11-29T00:00:00Z'), false);

  const trashed = buildSoftDeleteState('user-a', '2026-11-29T00:00:00Z');
  assert.equal(trashed.deletedBy, 'user-a');
  assert.equal(canRecoverFromTrash(trashed, '2026-12-10T00:00:00Z'), true);
  assert.equal(canPermanentlyDelete(trashed, false, '2026-12-10T00:00:00Z'), false);
  assert.equal(canPermanentlyDelete(trashed, true, '2026-12-10T00:00:00Z'), true);
  assert.equal(canPermanentlyDelete(trashed, false, '2027-01-05T00:00:00Z'), true);
});

test('offline queue never reports delivery before server confirmation and deduplicates operations', () => {
  const q1 = enqueueIdempotentOperation([], {
    operationId: 'op-1',
    kind: 'send_doodle',
    createdAtIso: '2026-11-29T00:00:00Z',
  });
  assert.equal(q1.length, 1);
  assert.equal(isDeliveredToPartner(q1[0]!), false);

  // Duplicate operation ID is ignored (idempotent)
  const q2 = enqueueIdempotentOperation(q1, {
    operationId: 'op-1',
    kind: 'send_doodle',
    createdAtIso: '2026-11-29T00:01:00Z',
  });
  assert.equal(q2.length, 1);

  // Exponential backoff caps cleanly
  assert.equal(computeRetryBackoffMs(1), 1500);
  assert.equal(computeRetryBackoffMs(3), 6000);
  assert.equal(computeRetryBackoffMs(10), 60000);
});

test('together streak requires both members to perform qualifying activities (app_open excluded)', () => {
  const result = evaluateSharedStreak({
    memberIds: ['user-a', 'user-b'],
    todayLocalDate: '2026-11-29',
    activities: [
      { actorId: 'user-a', activityType: 'doodle_sent', localDate: '2026-11-27' },
      { actorId: 'user-b', activityType: 'prompt_responded', localDate: '2026-11-27' },
      { actorId: 'user-a', activityType: 'memory_saved', localDate: '2026-11-28' },
      { actorId: 'user-b', activityType: 'doodle_sent', localDate: '2026-11-28' },
      // On 2026-11-29, user-b only opened the app (does NOT count)
      { actorId: 'user-a', activityType: 'doodle_sent', localDate: '2026-11-29' },
      { actorId: 'user-b', activityType: 'app_open', localDate: '2026-11-29' },
    ],
  });

  assert.equal(result.currentStreak, 2);
  assert.equal(result.longestStreak, 2);
  assert.equal(result.lastQualifiedDate, '2026-11-28');
});

test('environment validator flags missing placeholders and rejects service-role exposure', () => {
  const unconfigured = validatePublicEnv({
    supabaseUrl: 'https://YOUR_PROJECT_REF.supabase.co',
    supabaseAnonKey: 'YOUR_SUPABASE_ANON_KEY',
  });
  assert.equal(unconfigured.isConfigured, false);
  assert.equal(unconfigured.missingKeys.length, 2);

  const leakedSecret = validatePublicEnv({
    supabaseUrl: 'https://abcd.supabase.co',
    supabaseAnonKey: 'eyJ_service_role_secret',
  });
  assert.equal(leakedSecret.isConfigured, false);
  assert.equal(leakedSecret.validationIssues.length, 1);

  const valid = validatePublicEnv({
    supabaseUrl: 'https://abcd.supabase.co',
    supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anon',
    appEnv: 'development',
  });
  assert.equal(valid.isConfigured, true);
});

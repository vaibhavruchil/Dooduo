import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PUSH_NOTIFICATION_BODY,
  InMemoryDeliveryTestHarness,
  buildPrivacySafeNotificationCopy,
  describeDeliveryStatus,
  isValidDeliveryTransition,
  isWithinQuietHours,
  reconcileInboxItems,
} from './deliveryEngine';
import type { ReceivedDoodleItem } from './types';

function setupTwoUserHarness() {
  const harness = new InMemoryDeliveryTestHarness();
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  const userC = '33333333-3333-4333-8333-333333333333';
  const connId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const sharedCanvasId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const privateCanvasId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  harness.connections.set(connId, {
    id: connId,
    status: 'active',
    memberIds: [userA, userB],
  });
  harness.canvases.set(sharedCanvasId, {
    id: sharedCanvasId,
    ownerId: userA,
    connectionId: connId,
    visibility: 'shared',
  });
  harness.canvases.set(privateCanvasId, {
    id: privateCanvasId,
    ownerId: userA,
    connectionId: null,
    visibility: 'private',
  });

  return { harness, userA, userB, userC, connId, sharedCanvasId, privateCanvasId };
}

test('[Isolated Unit Harness] valid shared doodle delivery resolves partner, preserves history, and updates latest pointer', () => {
  const { harness, userA, userB, sharedCanvasId } = setupTwoUserHarness();

  const first = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: sharedCanvasId,
    clientOperationId: 'op-1',
  });
  assert.equal(first.ok, true);
  assert.equal(first.idempotentReplay, false);
  assert.equal(first.delivery?.recipientId, userB);
  assert.equal(first.delivery?.status, 'delivered');

  const second = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: sharedCanvasId,
    clientOperationId: 'op-2',
  });
  assert.equal(second.ok, true);
  assert.equal(harness.doodleHistory.length, 2, 'Older doodle must remain in history');
  assert.equal(
    harness.latestWidgetDoodleByRecipient.get(userB),
    second.delivery?.doodleId,
    'Latest pointer should update to newest doodle'
  );
});

test('[Isolated Unit Harness] rejects private doodles, arbitrary recipients, self-delivery, and disconnected connections', () => {
  const { harness, userA, userC, connId, sharedCanvasId, privateCanvasId } = setupTwoUserHarness();

  // Private doodle rejection
  const priv = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: privateCanvasId,
    clientOperationId: 'op-private',
  });
  assert.equal(priv.ok, false);
  assert.equal(priv.code, 'PRIVATE_DOODLE_REJECTED');

  // Self-delivery rejection
  const self = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: sharedCanvasId,
    clientOperationId: 'op-self',
    requestedRecipientId: userA,
  });
  assert.equal(self.ok, false);
  assert.equal(self.code, 'SELF_DELIVERY_REJECTED');

  // Arbitrary unauthorized recipient rejection
  const unauthorized = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: sharedCanvasId,
    clientOperationId: 'op-unauth-recipient',
    requestedRecipientId: userC,
  });
  assert.equal(unauthorized.ok, false);
  assert.equal(unauthorized.code, 'UNAUTHORIZED_RECIPIENT');

  // Disconnected connection rejection
  harness.connections.get(connId)!.status = 'disconnected';
  const disconnected = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: sharedCanvasId,
    clientOperationId: 'op-disconnected',
  });
  assert.equal(disconnected.ok, false);
  assert.equal(disconnected.code, 'CONNECTION_DISCONNECTED');
});

test('[Isolated Unit Harness] duplicate send prevention, retry without duplicates, and idempotent viewed status', () => {
  const { harness, userA, userB, sharedCanvasId } = setupTwoUserHarness();

  // First attempt fails transiently
  const failed = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: sharedCanvasId,
    clientOperationId: 'op-retry-1',
    simulateTransientFailure: true,
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.delivery?.status, 'failed');
  assert.equal(harness.deliveries.size, 1);

  // Retry with the same clientOperationId succeeds without creating a second delivery row
  const retried = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: sharedCanvasId,
    clientOperationId: 'op-retry-1',
    simulateTransientFailure: false,
  });
  assert.equal(retried.ok, true);
  assert.equal(retried.delivery?.status, 'delivered');
  assert.equal(retried.delivery?.attemptCount, 2);
  assert.equal(harness.deliveries.size, 1, 'Retry must not duplicate delivery rows');

  // Repeated send with same clientOperationId returns idempotent replay
  const duplicate = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: sharedCanvasId,
    clientOperationId: 'op-retry-1',
  });
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.idempotentReplay, true);
  assert.equal(harness.deliveries.size, 1);

  // Sender cannot mark doodle as viewed
  const senderView = harness.markViewed(retried.delivery!.id, userA);
  assert.equal(senderView.ok, false);

  // Recipient opens doodle once -> viewed
  const firstOpen = harness.markViewed(retried.delivery!.id, userB, '2026-11-29T10:00:00Z');
  assert.equal(firstOpen.ok, true);
  assert.equal(firstOpen.alreadyViewed, false);
  assert.equal(firstOpen.delivery?.status, 'viewed');

  // Recipient opens same doodle again -> idempotent, preserves original viewedAt
  const secondOpen = harness.markViewed(retried.delivery!.id, userB, '2026-11-29T10:05:00Z');
  assert.equal(secondOpen.ok, true);
  assert.equal(secondOpen.alreadyViewed, true);
  assert.equal(secondOpen.delivery?.viewedAt, '2026-11-29T10:00:00Z');
});

test('[Isolated Unit Harness] duplicate notification prevention and invalid token cleanup across multi-device user', () => {
  const { harness, userA, userB, sharedCanvasId } = setupTwoUserHarness();

  harness.deviceTokens.set('tok-ios', {
    id: 'tok-ios',
    userId: userB,
    platform: 'ios',
    pushToken: 'apns-token-valid-1234567890',
    isActive: true,
  });
  harness.deviceTokens.set('tok-android-stale', {
    id: 'tok-android-stale',
    userId: userB,
    platform: 'android',
    pushToken: 'fcm-token-stale-1234567890',
    isActive: true,
  });

  const sent = harness.sendSharedDoodle({
    authenticatedSenderId: userA,
    canvasSessionId: sharedCanvasId,
    clientOperationId: 'op-notif-1',
  });
  assert.equal(sent.ok, true);

  // First dispatch: iOS succeeds, Android token is stale and deactivated
  const firstDispatch = harness.dispatchNotificationsForDelivery(sent.delivery!.id, {
    invalidTokenIds: ['tok-android-stale'],
  });
  assert.equal(firstDispatch.sent, 1);
  assert.equal(firstDispatch.deactivatedTokens, 1);
  assert.equal(harness.deviceTokens.get('tok-android-stale')?.isActive, false);

  // Retry dispatch: iOS device is deduplicated (not double-notified), stale token skipped
  const secondDispatch = harness.dispatchNotificationsForDelivery(sent.delivery!.id);
  assert.equal(secondDispatch.sent, 0);
  assert.equal(secondDispatch.skippedDuplicates, 1);
});

test('delivery status transitions, privacy copy, quiet hours, and inbox reconciliation preserve history', () => {
  assert.equal(isValidDeliveryTransition('draft', 'queued'), true);
  assert.equal(isValidDeliveryTransition('queued', 'processing'), true);
  assert.equal(isValidDeliveryTransition('processing', 'delivered'), true);
  assert.equal(isValidDeliveryTransition('delivered', 'viewed'), true);
  assert.equal(isValidDeliveryTransition('viewed', 'viewed'), true);
  assert.equal(isValidDeliveryTransition('failed', 'queued'), true);
  assert.equal(isValidDeliveryTransition('draft', 'delivered'), false);
  assert.equal(isValidDeliveryTransition('viewed', 'draft'), false);

  const deliveredMeta = describeDeliveryStatus('delivered');
  assert.equal(deliveredMeta.impliesOsPushDisplayed, false);

  const copy = buildPrivacySafeNotificationCopy({
    doodleId: 'doodle-123',
    senderName: 'Maya',
    allowLockScreenPreview: false,
  });
  assert.equal(copy.body, DEFAULT_PUSH_NOTIFICATION_BODY);
  assert.equal(copy.containsDoodleContent, false);
  assert.equal(copy.deepLink, 'dooduo://doodle/doodle-123');

  // Quiet hours overnight check (23:15 UTC inside 22:00..07:00)
  assert.equal(isWithinQuietHours(new Date('2026-11-29T23:15:00Z'), 'UTC', '22:00', '07:00'), true);
  assert.equal(isWithinQuietHours(new Date('2026-11-29T14:00:00Z'), 'UTC', '22:00', '07:00'), false);

  // Inbox reconciliation deduplicates and preserves older doodles
  const older: ReceivedDoodleItem = {
    deliveryId: 'del-1',
    doodleId: 'd-1',
    connectionId: 'c-1',
    senderId: 'u-a',
    senderName: 'Maya',
    senderAvatarPath: null,
    recipientId: 'u-b',
    status: 'viewed',
    caption: 'Morning coffee',
    vectorPayload: {},
    previewStoragePath: null,
    replyToDoodleId: null,
    deliveredAt: '2026-11-29T08:00:00Z',
    viewedAt: '2026-11-29T08:05:00Z',
    createdAt: '2026-11-29T08:00:00Z',
  };
  const newer: ReceivedDoodleItem = {
    ...older,
    deliveryId: 'del-2',
    doodleId: 'd-2',
    status: 'delivered',
    caption: 'Afternoon sun',
    deliveredAt: '2026-11-29T12:00:00Z',
    viewedAt: null,
    createdAt: '2026-11-29T12:00:00Z',
  };

  const reconciled = reconcileInboxItems([older], [newer, { ...older, status: 'delivered', viewedAt: null }]);
  assert.equal(reconciled.items.length, 2);
  assert.equal(reconciled.latestDoodle?.deliveryId, 'del-2');
  assert.equal(reconciled.unreadCount, 1);
  assert.equal(
    reconciled.items.find((i) => i.deliveryId === 'del-1')?.status,
    'viewed',
    'Stale event must never regress viewed back to delivered'
  );
});

test('Phase 4 SQL migration 005 & Edge Function enforce RLS, idempotency, privacy, and zero client secrets', () => {
  const migrationSql = fs.readFileSync(
    path.resolve('supabase/migrations/20261129000005_phase4_delivery_notifications.sql'),
    'utf8'
  );
  const edgeFn = fs.readFileSync(
    path.resolve('supabase/functions/send-doodle-push/index.ts'),
    'utf8'
  );

  // Verify new tables, constraints, RLS, and RPCs
  assert.match(migrationSql, /create table if not exists public\.doodle_deliveries/i);
  assert.match(migrationSql, /create table if not exists public\.delivery_attempts/i);
  assert.match(migrationSql, /create table if not exists public\.notification_dispatch/i);
  assert.match(migrationSql, /check \(sender_id <> recipient_id\)/i);
  assert.match(migrationSql, /unique \(sender_id, client_operation_id\)/i);
  assert.match(migrationSql, /alter table public\.doodle_deliveries enable row level security/i);
  assert.match(migrationSql, /alter table public\.delivery_attempts enable row level security/i);
  assert.match(migrationSql, /alter table public\.notification_dispatch enable row level security/i);
  assert.match(migrationSql, /create or replace function public\.send_shared_doodle/i);
  assert.match(migrationSql, /create or replace function public\.mark_doodle_viewed/i);
  assert.match(migrationSql, /create or replace function public\.get_recipient_inbox/i);
  assert.match(migrationSql, /create or replace function public\.register_device_push_token/i);
  assert.match(migrationSql, /revoke all on function public\.send_shared_doodle/i);
  assert.match(migrationSql, /You received a little surprise on Dooduo\./);

  // Verify Edge Function checks auth, sender match, privacy copy, and reads keys only from Deno.env
  assert.match(edgeFn, /userClient\.auth\.getUser\(\)/);
  assert.match(edgeFn, /delivery\.sender_id !== user\.id/);
  assert.match(edgeFn, /You received a little surprise on Dooduo\./);
  assert.match(edgeFn, /Deno\.env\.get\('FCM_SERVICE_ACCOUNT_JSON'\)/);
  assert.match(edgeFn, /Deno\.env\.get\('APNS_PRIVATE_KEY_P8'\)/);
});

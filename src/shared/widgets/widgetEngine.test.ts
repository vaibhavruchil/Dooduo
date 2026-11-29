import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DOODUO_IOS_APP_GROUP,
  DOODUO_WIDGET_EMPTY_COPY,
  WIDGET_SIZE_SPECS,
} from './types';
import {
  InMemoryWidgetPipelineHarness,
  buildWidgetCacheFileName,
  createEmptyWidgetSnapshot,
  describeDeepLinkError,
  isSignedUrlExpired,
  parseWidgetDeepLink,
  sanitizeCacheFileName,
  shouldApplyWidgetUpdate,
} from './widgetEngine';

const CONN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const USER_C = '33333333-3333-4333-8333-333333333333';
const DOODLE_1 = '44444444-4444-4444-8444-444444444401';
const DOODLE_2 = '44444444-4444-4444-8444-444444444402';
const PRIVATE_DOODLE = '44444444-4444-4444-8444-444444444499';

test('[Phase 5 Unit Harness] initial widget installation & empty state use warm Dooduo copy', () => {
  const empty = createEmptyWidgetSnapshot(CONN_ID, 0);
  assert.equal(empty.status, 'empty');
  assert.equal(empty.message, DOODUO_WIDGET_EMPTY_COPY);
  assert.equal(empty.deepLink, 'dooduo://home');
  assert.equal(empty.cachedImageFileName, null);

  // Verify Small, Medium, and Large size contracts for both Android & iOS
  assert.deepEqual(
    WIDGET_SIZE_SPECS.map((s) => s.id),
    ['small', 'medium', 'large']
  );
  assert.deepEqual(
    WIDGET_SIZE_SPECS.map((s) => s.iosFamily),
    ['systemSmall', 'systemMedium', 'systemLarge']
  );
});

test('[Phase 5 Unit Harness] latest received doodle updates recipient widget ONLY, preserves history, and ignores own sent doodle', () => {
  const harness = new InMemoryWidgetPipelineHarness();
  harness.pairUsers(CONN_ID, USER_A, USER_B);

  // User A sends Doodle 1 to User B
  harness.recordDoodle({
    id: DOODLE_1,
    connectionId: CONN_ID,
    creatorId: USER_A,
    recipientId: USER_B,
    visibility: 'shared',
    senderName: 'Maya',
    caption: 'Good morning!',
    previewStoragePath: `${CONN_ID}/${USER_A}/${DOODLE_1}.png`,
    backgroundTheme: 'cream',
    deliveredAt: '2026-11-29T09:00:00Z',
    revision: 1,
  });

  // Sender's own widget MUST ignore their own sent doodle
  const senderAttempt = harness.syncWidgetForUser({ userId: USER_A, doodleId: DOODLE_1 });
  assert.equal(senderAttempt.applied, false);
  assert.equal(senderAttempt.reason, 'sender_doodle_ignored');
  assert.equal(harness.getWidgetSnapshot(USER_A)?.status, 'empty');

  // Recipient's widget displays latest received doodle
  const r1 = harness.syncWidgetForUser({ userId: USER_B, doodleId: DOODLE_1 });
  assert.equal(r1.applied, true);
  assert.equal(r1.snapshot.status, 'ready');
  assert.equal(r1.snapshot.doodleId, DOODLE_1);
  assert.equal(r1.snapshot.senderName, 'Maya');
  assert.equal(r1.snapshot.deepLink, `dooduo://doodle/${DOODLE_1}`);
  assert.equal(harness.getCachedFiles(USER_B).length, 1);

  // User A sends Doodle 2 — widget updates to Doodle 2 while Doodle 1 stays in history
  harness.recordDoodle({
    id: DOODLE_2,
    connectionId: CONN_ID,
    creatorId: USER_A,
    recipientId: USER_B,
    visibility: 'shared',
    senderName: 'Maya',
    caption: 'Coffee break',
    previewStoragePath: `${CONN_ID}/${USER_A}/${DOODLE_2}.png`,
    backgroundTheme: 'blush',
    deliveredAt: '2026-11-29T10:30:00Z',
    revision: 2,
  });

  const r2 = harness.syncWidgetForUser({ userId: USER_B, doodleId: DOODLE_2 });
  assert.equal(r2.applied, true);
  assert.equal(r2.snapshot.doodleId, DOODLE_2);
  assert.equal(r2.snapshot.revision, 2);
  // Old preview replaced in widget cache while full doodle history preserves both
  assert.deepEqual(harness.getCachedFiles(USER_B), [buildWidgetCacheFileName(DOODLE_2, 2)]);
  assert.deepEqual(harness.getRecipientHistory(USER_B), [DOODLE_1, DOODLE_2]);
});

test('[Phase 5 Unit Harness] out-of-order and stale update events never overwrite newer doodle', () => {
  const harness = new InMemoryWidgetPipelineHarness();
  harness.pairUsers(CONN_ID, USER_A, USER_B);

  harness.recordDoodle({
    id: DOODLE_1,
    connectionId: CONN_ID,
    creatorId: USER_A,
    recipientId: USER_B,
    visibility: 'shared',
    senderName: 'Maya',
    caption: 'Older doodle',
    previewStoragePath: `${CONN_ID}/${USER_A}/${DOODLE_1}.png`,
    backgroundTheme: 'cream',
    deliveredAt: '2026-11-29T09:00:00Z',
    revision: 1,
  });

  harness.recordDoodle({
    id: DOODLE_2,
    connectionId: CONN_ID,
    creatorId: USER_A,
    recipientId: USER_B,
    visibility: 'shared',
    senderName: 'Maya',
    caption: 'Newer doodle',
    previewStoragePath: `${CONN_ID}/${USER_A}/${DOODLE_2}.png`,
    backgroundTheme: 'lavender',
    deliveredAt: '2026-11-29T11:00:00Z',
    revision: 2,
  });

  // Newer doodle arrives first
  const first = harness.syncWidgetForUser({ userId: USER_B, doodleId: DOODLE_2 });
  assert.equal(first.applied, true);
  assert.equal(first.snapshot.doodleId, DOODLE_2);

  // Delayed out-of-order push arrives for Doodle 1 -> MUST be rejected
  const stale = harness.syncWidgetForUser({ userId: USER_B, doodleId: DOODLE_1 });
  assert.equal(stale.applied, false);
  assert.equal(stale.reason, 'out_of_order_older_delivered_at');
  assert.equal(harness.getWidgetSnapshot(USER_B)?.doodleId, DOODLE_2);
  assert.equal(harness.getWidgetSnapshot(USER_B)?.revision, 2);
});

test('[Phase 5 Unit Harness] handles missing preview images and recovers from expired signed URLs', () => {
  const harness = new InMemoryWidgetPipelineHarness();
  harness.pairUsers(CONN_ID, USER_A, USER_B);

  // Case A: Doodle with missing preview image degrades cleanly to image_missing
  harness.recordDoodle({
    id: DOODLE_1,
    connectionId: CONN_ID,
    creatorId: USER_A,
    recipientId: USER_B,
    visibility: 'shared',
    senderName: 'Maya',
    caption: 'No raster preview yet',
    previewStoragePath: null,
    backgroundTheme: 'mint',
    deliveredAt: '2026-11-29T09:00:00Z',
    revision: 1,
  });

  const missingPreview = harness.syncWidgetForUser({ userId: USER_B, doodleId: DOODLE_1 });
  assert.equal(missingPreview.applied, true);
  assert.equal(missingPreview.snapshot.status, 'image_missing');
  assert.equal(missingPreview.snapshot.cachedImageFileName, null);
  assert.equal(missingPreview.snapshot.deepLink, `dooduo://doodle/${DOODLE_1}`);

  // Case B: Expired signed URL triggers clean signed-URL refresh and succeeds
  const now = Date.parse('2026-11-29T12:00:00Z');
  assert.equal(isSignedUrlExpired('2026-11-29T11:55:00Z', now), true);
  assert.equal(isSignedUrlExpired('2026-11-29T12:00:10Z', now, 15_000), true); // inside skew window
  assert.equal(isSignedUrlExpired('2026-11-29T12:05:00Z', now, 15_000), false);

  harness.recordDoodle({
    id: DOODLE_2,
    connectionId: CONN_ID,
    creatorId: USER_A,
    recipientId: USER_B,
    visibility: 'shared',
    senderName: 'Maya',
    caption: 'Recovered preview',
    previewStoragePath: `${CONN_ID}/${USER_A}/${DOODLE_2}.png`,
    backgroundTheme: 'cream',
    deliveredAt: '2026-11-29T12:00:00Z',
    revision: 2,
  });

  const recovered = harness.syncWidgetForUser({
    userId: USER_B,
    doodleId: DOODLE_2,
    signedUrlExpiresAt: '2026-11-29T11:50:00Z', // expired
    nowMs: now,
  });
  assert.equal(recovered.refreshedSignedUrl, true);
  assert.equal(harness.getSignedUrlFetchCount(), 1);
  assert.equal(recovered.snapshot.status, 'ready');
  assert.ok(recovered.snapshot.cachedImageFileName);
});

test('[Phase 5 Unit Harness] logout and disconnect immediately clear cached preview files and widget state', () => {
  const harness = new InMemoryWidgetPipelineHarness();
  harness.pairUsers(CONN_ID, USER_A, USER_B);

  harness.recordDoodle({
    id: DOODLE_1,
    connectionId: CONN_ID,
    creatorId: USER_A,
    recipientId: USER_B,
    visibility: 'shared',
    senderName: 'Maya',
    caption: 'Secret heart',
    previewStoragePath: `${CONN_ID}/${USER_A}/${DOODLE_1}.png`,
    backgroundTheme: 'blush',
    deliveredAt: '2026-11-29T09:00:00Z',
    revision: 1,
  });

  harness.syncWidgetForUser({ userId: USER_B, doodleId: DOODLE_1 });
  assert.equal(harness.getCachedFiles(USER_B).length, 1);

  // Disconnect clears unauthorized cached files for both partners
  harness.disconnectConnection(CONN_ID);
  assert.equal(harness.getCachedFiles(USER_B).length, 0);
  assert.equal(harness.getWidgetSnapshot(USER_B)?.status, 'disconnected');
  assert.equal(harness.getWidgetSnapshot(USER_B)?.doodleId, null);
  assert.equal(harness.getWidgetSnapshot(USER_B)?.senderName, null);

  // Re-pair and test explicit logout purge
  harness.pairUsers(CONN_ID, USER_A, USER_B);
  harness.syncWidgetForUser({ userId: USER_B, doodleId: DOODLE_1 });
  assert.equal(harness.getCachedFiles(USER_B).length, 1);

  const clearedOnLogout = harness.purgeUserCache(USER_B, 'signed_out');
  assert.equal(clearedOnLogout.status, 'signed_out');
  assert.equal(harness.getCachedFiles(USER_B).length, 0);
  assert.equal(shouldApplyWidgetUpdate(harness.getWidgetSnapshot(USER_B), clearedOnLogout).apply, true);
});

test('[Phase 5 Unit Harness] deep links validate strict UUIDs, block private doodles, expired sessions, and path traversal', () => {
  // Strict deep-link parser checks
  const validDoodle = parseWidgetDeepLink(`dooduo://doodle/${DOODLE_1}`);
  assert.equal(validDoodle.valid, true);
  if (validDoodle.valid && validDoodle.kind === 'doodle') {
    assert.equal(validDoodle.doodleId, DOODLE_1);
  }

  assert.equal(parseWidgetDeepLink('https://evil.example/doodle/123').valid, false);
  assert.equal(parseWidgetDeepLink('dooduo://doodle/../../etc/passwd').valid, false);
  assert.equal(parseWidgetDeepLink('dooduo://doodle/not-a-uuid').valid, false);
  assert.equal(sanitizeCacheFileName('../secret.png'), null);
  assert.equal(sanitizeCacheFileName('widget_abc123_r1.png'), 'widget_abc123_r1.png');

  const harness = new InMemoryWidgetPipelineHarness();
  harness.pairUsers(CONN_ID, USER_A, USER_B);

  harness.recordDoodle({
    id: DOODLE_1,
    connectionId: CONN_ID,
    creatorId: USER_A,
    recipientId: USER_B,
    visibility: 'shared',
    senderName: 'Maya',
    caption: 'Authorized shared doodle',
    previewStoragePath: null,
    backgroundTheme: 'cream',
    deliveredAt: '2026-11-29T09:00:00Z',
    revision: 1,
  });

  harness.recordDoodle({
    id: PRIVATE_DOODLE,
    connectionId: CONN_ID,
    creatorId: USER_A,
    recipientId: USER_A,
    visibility: 'private',
    senderName: 'Maya',
    caption: 'Private draft',
    previewStoragePath: null,
    backgroundTheme: 'cream',
    deliveredAt: '2026-11-29T09:05:00Z',
    revision: 2,
  });

  // Authorized recipient opens shared doodle deep link
  const ok = harness.resolveDeepLink({
    authenticatedUserId: USER_B,
    rawUrl: `dooduo://doodle/${DOODLE_1}`,
  });
  assert.equal(ok.authorized, true);
  assert.equal(ok.doodleId, DOODLE_1);

  // Private doodle deep link MUST be forbidden
  const priv = harness.resolveDeepLink({
    authenticatedUserId: USER_B,
    rawUrl: `dooduo://doodle/${PRIVATE_DOODLE}`,
  });
  assert.equal(priv.authorized, false);
  assert.equal(priv.reason, 'private_doodle_forbidden');
  assert.ok(describeDeepLinkError(priv.reason).includes('Private doodles'));

  // Expired session rejected cleanly
  const expired = harness.resolveDeepLink({
    authenticatedUserId: null,
    rawUrl: `dooduo://doodle/${DOODLE_1}`,
  });
  assert.equal(expired.authorized, false);
  assert.equal(expired.reason, 'session_expired');

  // Unauthorized third user rejected
  const intruder = harness.resolveDeepLink({
    authenticatedUserId: USER_C,
    rawUrl: `dooduo://doodle/${DOODLE_1}`,
  });
  assert.equal(intruder.authorized, false);
  assert.equal(intruder.reason, 'disconnected_or_unauthorized');
});

test('Phase 5 static audit: Migration 006, Android Kotlin Glance, iOS SwiftUI WidgetKit, and Expo plugin enforce security & App Group config', () => {
  const root = process.cwd();
  const migration006 = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261129000006_phase5_widgets.sql'),
    'utf8'
  );
  const androidDataKt = fs.readFileSync(
    path.join(root, 'mobile/targets/android-widget/DooduoWidgetData.kt'),
    'utf8'
  );
  const androidWidgetKt = fs.readFileSync(
    path.join(root, 'mobile/targets/android-widget/DooduoWidget.kt'),
    'utf8'
  );
  const androidWorkerKt = fs.readFileSync(
    path.join(root, 'mobile/targets/android-widget/DooduoWidgetRefreshWorker.kt'),
    'utf8'
  );
  const iosDataSwift = fs.readFileSync(
    path.join(root, 'mobile/targets/ios-widget/DooduoWidgetData.swift'),
    'utf8'
  );
  const iosViewsSwift = fs.readFileSync(
    path.join(root, 'mobile/targets/ios-widget/DooduoWidgetViews.swift'),
    'utf8'
  );
  const iosEntitlements = fs.readFileSync(
    path.join(root, 'mobile/targets/ios-widget/DooduoWidgetExtension.entitlements'),
    'utf8'
  );
  const expoPlugin = fs.readFileSync(
    path.join(root, 'mobile/plugins/withDooduoWidgets.js'),
    'utf8'
  );

  // Migration 006 invariants
  assert.ok(migration006.includes('guard_widget_state_monotonic'));
  assert.ok(migration006.includes('get_latest_widget_state()'));
  assert.ok(migration006.includes('get_authorized_doodle_for_deep_link('));
  assert.ok(migration006.includes('private_doodle_forbidden'));
  assert.ok(migration006.includes('alter publication supabase_realtime add table public.widget_state'));

  // Android Glance + WorkManager + light/dark + path confinement + zero secrets
  assert.ok(androidWidgetKt.includes('GlanceAppWidget'));
  assert.ok(androidWidgetKt.includes('SizeMode.Responsive'));
  assert.ok(androidWidgetKt.includes('ColorProvider(day ='));
  assert.ok(androidWorkerKt.includes('CoroutineWorker'));
  assert.ok(androidDataKt.includes('canonicalBase + File.separator'));
  assert.ok(!androidDataKt.includes('SERVICE_ROLE'));

  // iOS WidgetKit + App Group + Light/Dark + file protection + zero secrets
  assert.ok(iosDataSwift.includes(DOODUO_IOS_APP_GROUP));
  assert.ok(iosEntitlements.includes(DOODUO_IOS_APP_GROUP));
  assert.ok(iosViewsSwift.includes('@Environment(\\.colorScheme)'));
  assert.ok(iosViewsSwift.includes('.widgetURL(entry.deepLinkURL)'));
  assert.ok(iosDataSwift.includes('completeUntilFirstUserAuthentication'));
  assert.ok(!iosDataSwift.includes('SERVICE_ROLE'));

  // Expo Config Plugin wires both Android Glance & iOS App Group
  assert.ok(expoPlugin.includes('androidx.glance:glance-appwidget'));
  assert.ok(expoPlugin.includes('androidx.work:work-runtime-ktx'));
  assert.ok(expoPlugin.includes(DOODUO_IOS_APP_GROUP));
});

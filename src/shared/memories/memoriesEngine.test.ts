import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildMediaStoragePath,
  computeResizeDimensions,
  computeTrashRetentionStatus,
  formatDateOnlyHuman,
  groupMemoriesByMonthYear,
  InMemoryMemoriesTestHarness,
  isUploadTransitionValid,
  isValidDateOnly,
  SignedUrlCache,
  validateAlbumInput,
  validateImageCandidate,
  validateImportantDateInput,
  validateMemoryInput,
} from './memoriesEngine';
import type { PhotoUploadTask, SharedMemoryItem } from './types';

function makeTask(overrides: Partial<PhotoUploadTask> = {}): PhotoUploadTask {
  return {
    clientOperationId: '11111111-1111-4111-8111-111111111111',
    localUri: 'file:///tmp/photo.jpg',
    compressedUri: 'file:///tmp/photo_1600.jpg',
    thumbnailUri: 'file:///tmp/photo_480.jpg',
    mimeType: 'image/jpeg',
    byteSize: 420_000,
    width: 1600,
    height: 1200,
    caption: 'Rainy afternoon coffee',
    albumId: null,
    memoryId: null,
    status: 'compressing',
    progress: 30,
    attempts: 0,
    errorMessage: null,
    uploadedMedia: null,
    ...overrides,
  };
}

test('date-only validation and human formatting are timezone-safe and reject invalid calendar dates', () => {
  assert.equal(isValidDateOnly('2026-11-29'), true);
  assert.equal(isValidDateOnly('2024-02-29'), true); // leap year
  assert.equal(isValidDateOnly('2026-02-29'), false); // non-leap year
  assert.equal(isValidDateOnly('2026-02-30'), false);
  assert.equal(isValidDateOnly('2026-13-01'), false);
  assert.equal(isValidDateOnly('11/29/2026'), false);
  assert.equal(isValidDateOnly(''), false);
  assert.equal(formatDateOnlyHuman('2026-01-01'), 'January 1, 2026');
  assert.equal(formatDateOnlyHuman('2026-11-29'), 'November 29, 2026');
});

test('memory, album, important date, and image validators enforce strict bounds', () => {
  assert.equal(
    validateMemoryInput({ title: 'First picnic', memoryDate: '2026-05-14' }).valid,
    true
  );
  assert.equal(
    validateMemoryInput({ title: '   ', memoryDate: '2026-05-14' }).valid,
    false
  );
  assert.equal(
    validateMemoryInput({ title: 'Bad date', memoryDate: '2026-04-31' }).valid,
    false
  );

  assert.equal(validateAlbumInput({ title: 'Summer Roadtrip' }).valid, true);
  assert.equal(validateAlbumInput({ title: '' }).valid, false);
  assert.equal(validateAlbumInput({ title: 'a'.repeat(81) }).valid, false);

  assert.equal(
    validateImportantDateInput({
      title: 'Met at the bookshop',
      eventDate: '2023-09-12',
      category: 'first_meeting',
    }).valid,
    true
  );
  assert.equal(
    validateImportantDateInput({
      title: 'Invalid date',
      eventDate: '2023-02-30',
      category: 'anniversary',
    }).valid,
    false
  );

  assert.equal(validateImageCandidate({ mimeType: 'image/jpeg', byteSize: 512_000 }).valid, true);
  assert.equal(validateImageCandidate({ mimeType: 'image/heic', byteSize: 2_000_000 }).valid, true);
  assert.equal(validateImageCandidate({ mimeType: 'application/pdf', byteSize: 5000 }).valid, false);
  assert.equal(validateImageCandidate({ mimeType: 'image/png', byteSize: 0 }).valid, false);
  assert.equal(
    validateImageCandidate({ mimeType: 'image/jpeg', byteSize: 55 * 1024 * 1024 }).valid,
    false
  );
});

test('computeResizeDimensions preserves aspect ratio and avoids upscaling small photos', () => {
  const downscaledLandscape = computeResizeDimensions(4000, 3000, 1600);
  assert.deepEqual(downscaledLandscape, { width: 1600, height: 1200, resized: true });

  const downscaledPortrait = computeResizeDimensions(1500, 3000, 480);
  assert.deepEqual(downscaledPortrait, { width: 240, height: 480, resized: true });

  const alreadySmall = computeResizeDimensions(800, 600, 1600);
  assert.deepEqual(alreadySmall, { width: 800, height: 600, resized: false });
});

test('upload transition state machine requires backend registration before uploaded and supports retry', () => {
  assert.equal(isUploadTransitionValid('picking', 'compressing'), true);
  assert.equal(isUploadTransitionValid('compressing', 'uploading'), true);
  assert.equal(isUploadTransitionValid('uploading', 'registering'), true);
  assert.equal(isUploadTransitionValid('registering', 'uploaded'), true);

  // Cannot falsely jump straight to uploaded without uploading & registering
  assert.equal(isUploadTransitionValid('picking', 'uploaded'), false);
  assert.equal(isUploadTransitionValid('compressing', 'uploaded'), false);
  assert.equal(isUploadTransitionValid('uploading', 'uploaded'), false);

  // Retry paths from failed state
  assert.equal(isUploadTransitionValid('failed', 'uploading'), true);
  assert.equal(isUploadTransitionValid('failed', 'registering'), true);
});

test('buildMediaStoragePath creates strictly connection-scoped private paths', () => {
  const fullPath = buildMediaStoragePath({
    connectionId: 'conn-1',
    uploaderId: 'user-a',
    clientOperationId: 'op-123',
    variant: 'full',
  });
  const thumbPath = buildMediaStoragePath({
    connectionId: 'conn-1',
    uploaderId: 'user-a',
    clientOperationId: 'op-123',
    variant: 'thumb',
    extension: 'webp',
  });
  assert.equal(fullPath, 'conn-1/user-a/op-123.jpg');
  assert.equal(thumbPath, 'conn-1/user-a/op-123_thumb.webp');
});

test('groupMemoriesByMonthYear sorts newest-first without timezone shifts', () => {
  const makeMem = (id: string, memoryDate: string, createdAt: string): SharedMemoryItem => ({
    id,
    connectionId: 'conn-1',
    createdBy: 'user-a',
    creatorName: 'Alex',
    albumId: null,
    memoryType: 'photo',
    doodleId: null,
    title: id,
    caption: null,
    personalNote: null,
    memoryDate,
    isImportantDate: false,
    media: [],
    reactions: [],
    createdAt,
    updatedAt: createdAt,
  });

  const groups = groupMemoriesByMonthYear([
    makeMem('older', '2026-10-01', '2026-10-01T10:00:00Z'),
    makeMem('newest', '2026-11-29', '2026-11-29T18:00:00Z'),
    makeMem('nov-earlier', '2026-11-01', '2026-11-01T00:01:00Z'),
  ]);

  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.groupKey, '2026-11');
  assert.equal(groups[0]?.label, 'November 2026');
  assert.deepEqual(
    groups[0]?.memories.map((m) => m.id),
    ['newest', 'nov-earlier']
  );
  assert.equal(groups[1]?.groupKey, '2026-10');
  assert.equal(groups[1]?.label, 'October 2026');
});

test('computeTrashRetentionStatus derives expiry strictly from server UTC clock', () => {
  const deletedAt = '2026-11-01T12:00:00.000Z';
  const purgeAfter = '2026-12-01T12:00:00.000Z';

  const active = computeTrashRetentionStatus({
    deletedAtIso: deletedAt,
    purgeAfterIso: purgeAfter,
    serverNowIso: '2026-11-29T12:00:00.000Z',
  });
  assert.equal(active.isExpired, false);
  assert.equal(active.remainingDays, 2);
  assert.equal(active.label, '2 days left to restore');

  const expired = computeTrashRetentionStatus({
    deletedAtIso: deletedAt,
    purgeAfterIso: purgeAfter,
    serverNowIso: '2026-12-01T12:00:01.000Z',
  });
  assert.equal(expired.isExpired, true);
  assert.equal(expired.remainingSeconds, 0);
  assert.equal(expired.label, 'Recovery period expired');
});

test('SignedUrlCache caches valid URLs, evicts near expiry skew, and clears cleanly', () => {
  const cache = new SignedUrlCache();
  cache.set('conn/user/photo.jpg', 'https://signed.example/1', 300, 1_000_000);
  assert.equal(cache.get('conn/user/photo.jpg', 1_050_000), 'https://signed.example/1');
  // Within 15s skew window of expiry -> invalidated
  assert.equal(cache.get('conn/user/photo.jpg', 1_290_000), null);

  cache.set('conn/user/photo2.jpg', 'https://signed.example/2', 300, 1_000_000);
  cache.clear();
  assert.equal(cache.get('conn/user/photo2.jpg', 1_001_000), null);
});

test('harness enforces idempotent photo upload retry, two-person isolation, and private doodle rejection', () => {
  const harness = new InMemoryMemoriesTestHarness();
  harness.pairUsers('conn-ab', 'user-a', 'user-b');
  harness.pairUsers('conn-cd', 'user-c', 'user-d');
  harness.registerPrivateDoodle('priv-doodle-1');

  // 1) Network failure keeps clientOperationId intact and does not create media row
  const opTask = makeTask({ clientOperationId: 'op-retry-1' });
  const failedAttempt = harness.uploadPhoto({
    userId: 'user-a',
    task: opTask,
    simulateNetworkFail: true,
  });
  assert.equal(failedAttempt.task.status, 'failed');
  assert.equal(failedAttempt.task.uploadedMedia, null);
  assert.equal(harness.getMediaCount(), 0);

  // 2) Retry succeeds and creates exactly 1 media row
  const retrySuccess = harness.uploadPhoto({
    userId: 'user-a',
    task: failedAttempt.task,
  });
  assert.equal(retrySuccess.task.status, 'uploaded');
  assert.equal(retrySuccess.idempotentReplay, false);
  assert.equal(harness.getMediaCount(), 1);

  // 3) Duplicate replay with same clientOperationId returns existing row without creating duplicate
  const replay = harness.uploadPhoto({
    userId: 'user-a',
    task: failedAttempt.task,
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.task.uploadedMedia?.id, retrySuccess.task.uploadedMedia?.id);
  assert.equal(harness.getMediaCount(), 1);

  // 4) Private doodle cannot be attached to a shared memory
  assert.throws(() => {
    harness.createMemory({
      userId: 'user-a',
      creatorName: 'Alex',
      clientOperationId: 'mem-priv-fail',
      title: 'Private leak attempt',
      memoryDate: '2026-11-29',
      doodleId: 'priv-doodle-1',
    });
  }, /Private doodles cannot be added/);

  // 5) Unrelated connection user-c cannot attach user-a's photo
  assert.throws(() => {
    harness.createMemory({
      userId: 'user-c',
      creatorName: 'Chris',
      clientOperationId: 'mem-cross-conn',
      title: 'Cross connection theft',
      memoryDate: '2026-11-29',
      mediaIds: [retrySuccess.task.uploadedMedia!.id],
    });
  }, /Unauthorized or unavailable photo/);
});

test('harness preserves original photos across multi-album links, album removal, and album deletion', () => {
  const harness = new InMemoryMemoriesTestHarness();
  harness.pairUsers('conn-ab', 'user-a', 'user-b');

  const upload = harness.uploadPhoto({
    userId: 'user-a',
    task: makeTask({ clientOperationId: 'op-multi-album' }),
  });
  const mediaId = upload.task.uploadedMedia!.id;

  const memory = harness.createMemory({
    userId: 'user-a',
    creatorName: 'Alex',
    clientOperationId: 'mem-multi-album',
    title: 'Sunset ferry',
    memoryDate: '2026-11-20',
    mediaIds: [mediaId],
  });

  const alb1 = harness.createAlbum('user-a', 'Trips');
  const alb2 = harness.createAlbum('user-b', 'Favorites');
  harness.addMediaToAlbum('user-a', alb1.id, mediaId);
  harness.addMediaToAlbum('user-b', alb2.id, mediaId);

  // Zero storage/media duplication across two albums
  assert.equal(harness.getMediaCount(), 1);

  // Removing from alb1 and deleting alb2 never deletes the original memory or photo
  harness.removeMediaFromAlbum('user-b', alb1.id, mediaId);
  harness.deleteAlbum('user-a', alb2.id);

  assert.equal(harness.getMediaCount(), 1);
  assert.equal(harness.getTimeline('user-b').some((m) => m.id === memory.id), true);
});

test('harness enforces 30-day trash recovery, post-expiry rejection, and reference-safe permanent purge', () => {
  const harness = new InMemoryMemoriesTestHarness();
  harness.pairUsers('conn-ab', 'user-a', 'user-b');

  const photoA = harness.uploadPhoto({
    userId: 'user-a',
    task: makeTask({ clientOperationId: 'op-trash-a' }),
  }).task.uploadedMedia!;
  const photoB = harness.uploadPhoto({
    userId: 'user-b',
    task: makeTask({ clientOperationId: 'op-trash-b' }),
  }).task.uploadedMedia!;

  const mem1 = harness.createMemory({
    userId: 'user-a',
    creatorName: 'Alex',
    clientOperationId: 'mem-trash-1',
    title: 'Autumn walk',
    memoryDate: '2026-11-01',
    mediaIds: [photoA.id],
  });

  const activeMem = harness.createMemory({
    userId: 'user-b',
    creatorName: 'Sam',
    clientOperationId: 'mem-keep-2',
    title: 'Still active memory referencing photoB',
    memoryDate: '2026-11-02',
    mediaIds: [photoB.id],
  });

  // Soft delete mem1 on Nov 1 -> invisible on timeline, restorable by partner on Nov 20
  harness.softDeleteMemory('user-a', mem1.id, '2026-11-01T10:00:00.000Z');
  assert.equal(harness.getTimeline('user-b').some((m) => m.id === mem1.id), false);

  harness.restoreMemory('user-b', mem1.id, '2026-11-20T10:00:00.000Z');
  assert.equal(harness.getTimeline('user-a').some((m) => m.id === mem1.id), true);

  // Soft delete mem1 and both photos on Nov 1, then advance server clock past 30 days (Dec 2)
  harness.softDeleteMemory('user-a', mem1.id, '2026-11-01T10:00:00.000Z');
  harness.softDeleteMedia('user-a', photoA.id, '2026-11-01T10:00:00.000Z');
  harness.softDeleteMedia('user-b', photoB.id, '2026-11-01T10:00:00.000Z');

  // Cannot restore after 30-day window expires
  assert.throws(() => {
    harness.restoreMemory('user-a', mem1.id, '2026-12-02T10:00:00.000Z');
  }, /30-day recovery period/);

  // Permanent purge removes expired mem1 & unreferenced photoA,
  // but MUST NOT purge photoB because activeMem still references photoB!
  const purge = harness.purgeExpiredTrash('2026-12-02T10:00:00.000Z');
  assert.equal(purge.purgedMemories, 1);
  assert.equal(purge.purgedMedia, 1);
  assert.equal(purge.queuedStoragePaths.includes(photoA.storagePath), true);
  assert.equal(purge.queuedStoragePaths.includes(photoB.storagePath), false);
  assert.equal(harness.getTimeline('user-a').some((m) => m.id === activeMem.id), true);

  // Disconnecting immediately revokes timeline access for both users
  harness.disconnect('conn-ab');
  assert.throws(() => harness.getTimeline('user-a'), /Active two-person connection required/);
  assert.throws(() => harness.getTimeline('user-b'), /Active two-person connection required/);
});

test('Migration 007 and cleanup-expired-trash Edge Function preserve strict security invariants', () => {
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20261129000007_phase6_shared_memories.sql'),
    'utf8'
  );
  const cleanupFn = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/functions/cleanup-expired-trash/index.ts'),
    'utf8'
  );

  // RLS enabled on all new Phase 6 tables
  assert.match(migrationSql, /alter table public\.memory_media enable row level security;/i);
  assert.match(migrationSql, /alter table public\.album_items enable row level security;/i);
  assert.match(migrationSql, /alter table public\.important_dates enable row level security;/i);
  assert.match(migrationSql, /alter table public\.storage_cleanup_queue enable row level security;/i);

  // Permanent purge RPC is revoked from authenticated and granted ONLY to service_role
  assert.match(
    migrationSql,
    /revoke all on function public\.purge_expired_trash_batch\(integer\) from public, anon, authenticated;/i
  );
  assert.match(
    migrationSql,
    /grant execute on function public\.purge_expired_trash_batch\(integer\) to service_role;/i
  );

  // Private doodles explicitly blocked from shared memories
  assert.match(migrationSql, /d\.visibility = 'shared'/i);

  // Edge function uses server-side env secrets & constant-time secret verification
  assert.match(cleanupFn, /Deno\.env\.get\('SUPABASE_SERVICE_ROLE_KEY'\)/);
  assert.match(cleanupFn, /Deno\.env\.get\('CRON_CLEANUP_SECRET'\)/);
  assert.match(cleanupFn, /timingSafeEqual/);
});

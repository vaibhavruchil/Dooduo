import {
  ALLOWED_PHOTO_MIME_TYPES,
  COMPRESSED_PHOTO_MAX_DIMENSION,
  MAX_PHOTO_BYTE_SIZE,
  TRASH_RETENTION_DAYS,
  type ImportantDateCategory,
  type MediaAssetItem,
  type MemoryTimelineGroup,
  type PhotoUploadStatus,
  type PhotoUploadTask,
  type SharedAlbumItem,
  type SharedMemoryItem,
} from './types';

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const ALLOWED_DATE_CATEGORIES: ReadonlySet<ImportantDateCategory> = new Set([
  'first_meeting',
  'birthday',
  'anniversary',
  'first_trip',
  'special_moment',
]);

/**
 * Strictly validates a calendar date-only string (`YYYY-MM-DD`) without timezone shifts.
 * Rejects impossible calendar dates such as 2026-02-30 or 2026-13-01.
 */
export function isValidDateOnly(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const match = DATE_ONLY_REGEX.exec(raw.trim());
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2150) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

/**
 * Formats a `YYYY-MM-DD` date string without constructing a local-timezone Midnight
 * Date that could shift backward/forward across timezones.
 */
export function formatDateOnlyHuman(dateOnly: string): string {
  const match = DATE_ONLY_REGEX.exec(dateOnly.trim());
  if (!match) return dateOnly;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const monthName = MONTH_NAMES[month - 1];
  if (!monthName) return dateOnly;
  return `${monthName} ${day}, ${year}`;
}

export function validateMemoryInput(input: {
  title: string;
  caption?: string | null;
  personalNote?: string | null;
  memoryDate: string;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const title = input.title.trim();
  if (title.length < 1 || title.length > 120) {
    errors.push('Memory title must be between 1 and 120 characters.');
  }
  if (input.caption && input.caption.trim().length > 1000) {
    errors.push('Description must be 1,000 characters or fewer.');
  }
  if (input.personalNote && input.personalNote.trim().length > 2000) {
    errors.push('Personal note must be 2,000 characters or fewer.');
  }
  if (!isValidDateOnly(input.memoryDate)) {
    errors.push('Memory date must be a valid YYYY-MM-DD calendar date.');
  }
  return { valid: errors.length === 0, errors };
}

export function validateAlbumInput(input: {
  title: string;
  description?: string | null;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const title = input.title.trim();
  if (title.length < 1 || title.length > 80) {
    errors.push('Album name must be between 1 and 80 characters.');
  }
  if (input.description && input.description.trim().length > 300) {
    errors.push('Album description must be 300 characters or fewer.');
  }
  return { valid: errors.length === 0, errors };
}

export function validateImportantDateInput(input: {
  title: string;
  eventDate: string;
  category: ImportantDateCategory;
  description?: string | null;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const title = input.title.trim();
  if (title.length < 1 || title.length > 120) {
    errors.push('Important date title must be between 1 and 120 characters.');
  }
  if (!isValidDateOnly(input.eventDate)) {
    errors.push('Important date must be a valid YYYY-MM-DD date.');
  }
  if (!ALLOWED_DATE_CATEGORIES.has(input.category)) {
    errors.push('Select a supported important date category.');
  }
  if (input.description && input.description.trim().length > 500) {
    errors.push('Description must be 500 characters or fewer.');
  }
  return { valid: errors.length === 0, errors };
}

export function validateImageCandidate(params: {
  mimeType: string;
  byteSize: number;
}): { valid: boolean; reason?: string } {
  if (!ALLOWED_PHOTO_MIME_TYPES.has(params.mimeType.toLowerCase())) {
    return {
      valid: false,
      reason: 'Supported photo formats are JPEG, PNG, WebP, and HEIC.',
    };
  }
  if (!Number.isFinite(params.byteSize) || params.byteSize <= 0) {
    return { valid: false, reason: 'Photo file appears to be empty.' };
  }
  if (params.byteSize > MAX_PHOTO_BYTE_SIZE) {
    return { valid: false, reason: 'Photo exceeds the 50 MB maximum upload limit.' };
  }
  return { valid: true };
}

/**
 * Computes aspect-ratio-preserving target dimensions for client-side image compression
 * and thumbnail generation without upscaling small photos.
 */
export function computeResizeDimensions(
  width: number,
  height: number,
  maxDimension: number = COMPRESSED_PHOTO_MAX_DIMENSION
): { width: number; height: number; resized: boolean } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);

  if (longest <= maxDimension) {
    return { width: safeW, height: safeH, resized: false };
  }

  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    resized: true,
  };
}

const ALLOWED_UPLOAD_TRANSITIONS: Record<PhotoUploadStatus, ReadonlySet<PhotoUploadStatus>> = {
  idle: new Set(['picking', 'compressing']),
  picking: new Set(['idle', 'compressing', 'failed']),
  compressing: new Set(['uploading', 'failed']),
  uploading: new Set(['registering', 'failed']),
  registering: new Set(['uploaded', 'failed']),
  uploaded: new Set(['uploaded']),
  failed: new Set(['compressing', 'uploading', 'registering']), // Retry paths
};

/**
 * Prevents skipping server confirmation (e.g. jumping straight from picking/compressing
 * to uploaded without uploading & registering on the backend).
 */
export function isUploadTransitionValid(
  from: PhotoUploadStatus,
  to: PhotoUploadStatus
): boolean {
  return ALLOWED_UPLOAD_TRANSITIONS[from]?.has(to) ?? false;
}

export function buildMediaStoragePath(params: {
  connectionId: string;
  uploaderId: string;
  clientOperationId: string;
  variant: 'full' | 'thumb';
  extension?: 'jpg' | 'png' | 'webp';
}): string {
  const ext = params.extension ?? 'jpg';
  const suffix = params.variant === 'thumb' ? '_thumb' : '';
  return `${params.connectionId}/${params.uploaderId}/${params.clientOperationId}${suffix}.${ext}`;
}

/**
 * Groups shared memories newest-first by calendar Month + Year using date-only
 * YYYY-MM-DD fields so timezone differences never shift a memory into the wrong month.
 */
export function groupMemoriesByMonthYear(
  memories: readonly SharedMemoryItem[]
): MemoryTimelineGroup[] {
  const sorted = [...memories].sort((a, b) => {
    const dateCmp = b.memoryDate.localeCompare(a.memoryDate);
    if (dateCmp !== 0) return dateCmp;
    return b.createdAt.localeCompare(a.createdAt);
  });

  const groups = new Map<string, MemoryTimelineGroup>();

  for (const memory of sorted) {
    const match = DATE_ONLY_REGEX.exec(memory.memoryDate);
    const groupKey = match ? `${match[1]}-${match[2]}` : 'unknown';
    const label = match
      ? `${MONTH_NAMES[Number(match[2]) - 1] ?? 'Unknown'} ${match[1]}`
      : 'Undated';

    let existing = groups.get(groupKey);
    if (!existing) {
      existing = { groupKey, label, memories: [] };
      groups.set(groupKey, existing);
    }
    existing.memories.push(memory);
  }

  return Array.from(groups.values());
}

/**
 * Computes remaining 30-day trash recovery status strictly from server-provided
 * timestamps (never trusting mobile device wall clocks for expiration enforcement).
 */
export function computeTrashRetentionStatus(params: {
  deletedAtIso: string;
  purgeAfterIso: string;
  serverNowIso: string;
}): {
  remainingSeconds: number;
  remainingDays: number;
  isExpired: boolean;
  label: string;
} {
  const purgeMs = Date.parse(params.purgeAfterIso);
  const nowMs = Date.parse(params.serverNowIso);
  if (Number.isNaN(purgeMs) || Number.isNaN(nowMs)) {
    return {
      remainingSeconds: 0,
      remainingDays: 0,
      isExpired: true,
      label: 'Expired',
    };
  }

  const remainingMs = Math.max(0, purgeMs - nowMs);
  const remainingSeconds = Math.floor(remainingMs / 1000);
  const isExpired = remainingMs <= 0;
  const remainingDays = isExpired ? 0 : Math.ceil(remainingSeconds / 86400);

  let label: string;
  if (isExpired) {
    label = 'Recovery period expired';
  } else if (remainingDays === 1) {
    label = '1 day left to restore';
  } else {
    label = `${remainingDays} days left to restore`;
  }

  return { remainingSeconds, remainingDays, isExpired, label };
}

/**
 * Lightweight in-memory short-lived signed URL cache avoiding redundant Storage
 * downloads when opening existing memories, while refreshing before expiration.
 */
export class SignedUrlCache {
  private entries = new Map<string, { url: string; expiresAtMs: number }>();

  get(storagePath: string, nowMs: number = Date.now(), skewMs = 15_000): string | null {
    const found = this.entries.get(storagePath);
    if (!found) return null;
    if (nowMs + skewMs >= found.expiresAtMs) {
      this.entries.delete(storagePath);
      return null;
    }
    return found.url;
  }

  set(storagePath: string, url: string, ttlSeconds: number, nowMs: number = Date.now()): void {
    this.entries.set(storagePath, {
      url,
      expiresAtMs: nowMs + Math.max(1, ttlSeconds) * 1000,
    });
  }

  clear(): void {
    this.entries.clear();
  }
}

// ============================================================================
// ISOLATED UNIT TEST HARNESS (NOT USED IN PRODUCTION RUNTIME)
// Models Migration 007 invariants for automated `node:test` verification:
//   * Two-person active connection isolation & disconnected revocation
//   * Private draft isolation
//   * Idempotent photo upload, failure + retry without duplicate media records
//   * Multi-photo memories & non-duplicating multi-album associations
//   * Safe album removal/deletion preserving original photos & memories
//   * 30-day server-clock trash deletion, restoration, post-expiry rejection,
//     and reference-checked permanent purge safeguards
// ============================================================================

interface HarnessMedia extends MediaAssetItem {
  deletedAt: string | null;
  deletedBy: string | null;
  purgeAfter: string | null;
}

interface HarnessMemory extends SharedMemoryItem {
  clientOperationId: string;
  deletedAt: string | null;
  deletedBy: string | null;
  purgeAfter: string | null;
}

interface HarnessAlbum extends SharedAlbumItem {
  mediaIds: Set<string>;
  memoryIds: Set<string>;
}

export class InMemoryMemoriesTestHarness {
  private connections = new Map<string, { status: 'active' | 'disconnected'; members: [string, string] }>();
  private mediaById = new Map<string, HarnessMedia>();
  private mediaByOp = new Map<string, string>(); // `${uploaderId}:${opId}` -> mediaId
  private memoriesById = new Map<string, HarnessMemory>();
  private memoriesByOp = new Map<string, string>();
  private privateDoodles = new Set<string>();
  private albumsById = new Map<string, HarnessAlbum>();
  private queuedStorageDeletes: string[] = [];
  private idCounter = 1;

  pairUsers(connectionId: string, userA: string, userB: string): void {
    this.connections.set(connectionId, { status: 'active', members: [userA, userB] });
  }

  disconnect(connectionId: string): void {
    const conn = this.connections.get(connectionId);
    if (conn) conn.status = 'disconnected';
  }

  registerPrivateDoodle(doodleId: string): void {
    this.privateDoodles.add(doodleId);
  }

  private requireActiveConn(userId: string): string {
    for (const [connId, info] of this.connections.entries()) {
      if (info.status === 'active' && info.members.includes(userId)) {
        return connId;
      }
    }
    throw new Error('Active two-person connection required.');
  }

  /**
   * Simulates client upload + server `register_uploaded_media` with retry support
   * and idempotent duplicate prevention.
   */
  uploadPhoto(params: {
    userId: string;
    task: PhotoUploadTask;
    simulateNetworkFail?: boolean;
    nowIso?: string;
  }): { task: PhotoUploadTask; idempotentReplay: boolean } {
    const connId = this.requireActiveConn(params.userId);
    const check = validateImageCandidate({
      mimeType: params.task.mimeType,
      byteSize: params.task.byteSize,
    });
    if (!check.valid) {
      return {
        idempotentReplay: false,
        task: {
          ...params.task,
          status: 'failed',
          attempts: params.task.attempts + 1,
          errorMessage: check.reason ?? 'Invalid image',
        },
      };
    }

    if (params.simulateNetworkFail) {
      return {
        idempotentReplay: false,
        task: {
          ...params.task,
          status: 'failed',
          progress: 60,
          attempts: params.task.attempts + 1,
          errorMessage: 'Network interrupted during upload. Retry preserved your operation ID.',
          uploadedMedia: null,
        },
      };
    }

    const opKey = `${params.userId}:${params.task.clientOperationId}`;
    const existingId = this.mediaByOp.get(opKey);
    if (existingId) {
      const existing = this.mediaById.get(existingId)!;
      return {
        idempotentReplay: true,
        task: {
          ...params.task,
          status: 'uploaded',
          progress: 100,
          errorMessage: null,
          uploadedMedia: existing,
        },
      };
    }

    const id = `media-${this.idCounter++}`;
    const created: HarnessMedia = {
      id,
      connectionId: connId,
      uploaderId: params.userId,
      clientOperationId: params.task.clientOperationId,
      storagePath: buildMediaStoragePath({
        connectionId: connId,
        uploaderId: params.userId,
        clientOperationId: params.task.clientOperationId,
        variant: 'full',
      }),
      thumbnailPath: buildMediaStoragePath({
        connectionId: connId,
        uploaderId: params.userId,
        clientOperationId: params.task.clientOperationId,
        variant: 'thumb',
      }),
      mimeType: params.task.mimeType,
      byteSize: params.task.byteSize,
      width: params.task.width,
      height: params.task.height,
      caption: params.task.caption,
      createdAt: params.nowIso ?? new Date().toISOString(),
      deletedAt: null,
      deletedBy: null,
      purgeAfter: null,
    };

    this.mediaById.set(id, created);
    this.mediaByOp.set(opKey, id);

    return {
      idempotentReplay: false,
      task: {
        ...params.task,
        status: 'uploaded',
        progress: 100,
        attempts: params.task.attempts + 1,
        errorMessage: null,
        uploadedMedia: created,
      },
    };
  }

  createMemory(params: {
    userId: string;
    creatorName: string;
    clientOperationId: string;
    title: string;
    caption?: string | null;
    memoryDate: string;
    mediaIds?: string[];
    doodleId?: string | null;
    nowIso?: string;
  }): HarnessMemory {
    const connId = this.requireActiveConn(params.userId);
    const validation = validateMemoryInput({
      title: params.title,
      caption: params.caption,
      memoryDate: params.memoryDate,
    });
    if (!validation.valid) {
      throw new Error(validation.errors[0]);
    }

    if (params.doodleId && this.privateDoodles.has(params.doodleId)) {
      throw new Error('Private doodles cannot be added to shared memories.');
    }

    const opKey = `${params.userId}:${params.clientOperationId}`;
    const existingId = this.memoriesByOp.get(opKey);
    if (existingId) {
      return this.memoriesById.get(existingId)!;
    }

    const attachedMedia: MediaAssetItem[] = [];
    for (const mid of params.mediaIds ?? []) {
      const m = this.mediaById.get(mid);
      if (!m || m.connectionId !== connId || m.deletedAt !== null) {
        throw new Error('Unauthorized or unavailable photo.');
      }
      attachedMedia.push(m);
    }

    const now = params.nowIso ?? new Date().toISOString();
    const id = `mem-${this.idCounter++}`;
    const mem: HarnessMemory = {
      id,
      connectionId: connId,
      createdBy: params.userId,
      creatorName: params.creatorName,
      albumId: null,
      memoryType: attachedMedia.length > 0 ? 'photo' : 'note',
      doodleId: params.doodleId ?? null,
      clientOperationId: params.clientOperationId,
      title: params.title.trim(),
      caption: params.caption?.trim() ?? null,
      personalNote: null,
      memoryDate: params.memoryDate,
      isImportantDate: false,
      media: attachedMedia,
      reactions: [],
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deletedBy: null,
      purgeAfter: null,
    };

    this.memoriesById.set(id, mem);
    this.memoriesByOp.set(opKey, id);
    return mem;
  }

  getTimeline(userId: string): HarnessMemory[] {
    const connId = this.requireActiveConn(userId);
    return Array.from(this.memoriesById.values()).filter(
      (m) => m.connectionId === connId && m.deletedAt === null
    );
  }

  createAlbum(userId: string, title: string, description?: string | null): HarnessAlbum {
    const connId = this.requireActiveConn(userId);
    const check = validateAlbumInput({ title, description });
    if (!check.valid) throw new Error(check.errors[0]);
    const id = `alb-${this.idCounter++}`;
    const now = new Date().toISOString();
    const album: HarnessAlbum = {
      id,
      connectionId: connId,
      createdBy: userId,
      title: title.trim(),
      description: description?.trim() ?? null,
      coverMediaId: null,
      coverThumbnailPath: null,
      itemCount: 0,
      createdAt: now,
      updatedAt: now,
      mediaIds: new Set(),
      memoryIds: new Set(),
    };
    this.albumsById.set(id, album);
    return album;
  }

  renameAlbum(userId: string, albumId: string, newTitle: string): HarnessAlbum {
    const connId = this.requireActiveConn(userId);
    const album = this.albumsById.get(albumId);
    if (!album || album.connectionId !== connId) throw new Error('Album unauthorized.');
    const check = validateAlbumInput({ title: newTitle });
    if (!check.valid) throw new Error(check.errors[0]);
    album.title = newTitle.trim();
    return album;
  }

  addMediaToAlbum(userId: string, albumId: string, mediaId: string): void {
    const connId = this.requireActiveConn(userId);
    const album = this.albumsById.get(albumId);
    const media = this.mediaById.get(mediaId);
    if (!album || album.connectionId !== connId) throw new Error('Album unauthorized.');
    if (!media || media.connectionId !== connId || media.deletedAt !== null) {
      throw new Error('Media unauthorized.');
    }
    album.mediaIds.add(mediaId);
    album.itemCount = album.mediaIds.size + album.memoryIds.size;
  }

  removeMediaFromAlbum(userId: string, albumId: string, mediaId: string): void {
    const connId = this.requireActiveConn(userId);
    const album = this.albumsById.get(albumId);
    if (!album || album.connectionId !== connId) throw new Error('Album unauthorized.');
    album.mediaIds.delete(mediaId);
    album.itemCount = album.mediaIds.size + album.memoryIds.size;
  }

  deleteAlbum(userId: string, albumId: string): void {
    const connId = this.requireActiveConn(userId);
    const album = this.albumsById.get(albumId);
    if (!album || album.connectionId !== connId) throw new Error('Album unauthorized.');
    this.albumsById.delete(albumId);
  }

  getMediaCount(): number {
    return this.mediaById.size;
  }

  softDeleteMemory(userId: string, memoryId: string, serverNowIso: string): HarnessMemory {
    const connId = this.requireActiveConn(userId);
    const mem = this.memoriesById.get(memoryId);
    if (!mem || mem.connectionId !== connId || mem.deletedAt !== null) {
      throw new Error('Memory unauthorized or already in trash.');
    }
    const nowMs = Date.parse(serverNowIso);
    const purgeMs = nowMs + TRASH_RETENTION_DAYS * 86400 * 1000;
    mem.deletedAt = serverNowIso;
    mem.deletedBy = userId;
    mem.purgeAfter = new Date(purgeMs).toISOString();
    return mem;
  }

  softDeleteMedia(userId: string, mediaId: string, serverNowIso: string): HarnessMedia {
    const connId = this.requireActiveConn(userId);
    const med = this.mediaById.get(mediaId);
    if (!med || med.connectionId !== connId || med.deletedAt !== null) {
      throw new Error('Media unauthorized or already in trash.');
    }
    const nowMs = Date.parse(serverNowIso);
    const purgeMs = nowMs + TRASH_RETENTION_DAYS * 86400 * 1000;
    med.deletedAt = serverNowIso;
    med.deletedBy = userId;
    med.purgeAfter = new Date(purgeMs).toISOString();
    return med;
  }

  restoreMemory(userId: string, memoryId: string, serverNowIso: string): HarnessMemory {
    const connId = this.requireActiveConn(userId);
    const mem = this.memoriesById.get(memoryId);
    if (!mem || mem.connectionId !== connId) throw new Error('Unauthorized.');
    if (!mem.deletedAt || !mem.purgeAfter) return mem;
    if (Date.parse(mem.purgeAfter) <= Date.parse(serverNowIso)) {
      throw new Error('The 30-day recovery period for this memory has expired.');
    }
    mem.deletedAt = null;
    mem.deletedBy = null;
    mem.purgeAfter = null;
    return mem;
  }

  /**
   * Mirrors `purge_expired_trash_batch`: never permanently deletes media still
   * referenced by any active memory or album.
   */
  purgeExpiredTrash(serverNowIso: string): {
    purgedMemories: number;
    purgedMedia: number;
    queuedStoragePaths: string[];
  } {
    const nowMs = Date.parse(serverNowIso);
    let purgedMemories = 0;
    let purgedMedia = 0;

    for (const [id, mem] of Array.from(this.memoriesById.entries())) {
      if (mem.deletedAt && mem.purgeAfter && Date.parse(mem.purgeAfter) <= nowMs) {
        this.memoriesById.delete(id);
        purgedMemories += 1;
      }
    }

    const newlyQueued: string[] = [];
    for (const [id, med] of Array.from(this.mediaById.entries())) {
      if (!med.deletedAt || !med.purgeAfter || Date.parse(med.purgeAfter) > nowMs) continue;

      const referencedByActiveMemory = Array.from(this.memoriesById.values()).some(
        (m) => m.deletedAt === null && m.media.some((item) => item.id === id)
      );
      const referencedByAlbum = Array.from(this.albumsById.values()).some(
        (a) => a.mediaIds.has(id) || a.coverMediaId === id
      );

      if (referencedByActiveMemory || referencedByAlbum) {
        continue; // Safeguard: do NOT permanently delete still-referenced files!
      }

      newlyQueued.push(med.storagePath);
      if (med.thumbnailPath) newlyQueued.push(med.thumbnailPath);
      this.queuedStorageDeletes.push(...newlyQueued);
      this.mediaById.delete(id);
      purgedMedia += 1;
    }

    return { purgedMemories, purgedMedia, queuedStoragePaths: newlyQueued };
  }
}

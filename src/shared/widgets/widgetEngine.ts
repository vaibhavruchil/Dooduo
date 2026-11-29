import {
  DOODUO_WIDGET_DISCONNECTED_COPY,
  DOODUO_WIDGET_EMPTY_COPY,
  DOODUO_WIDGET_IMAGE_MISSING_COPY,
  DOODUO_WIDGET_SIGNED_OUT_COPY,
  type AuthorizedDeepLinkReason,
  type BackendWidgetStateResponse,
  type WidgetBackgroundTheme,
  type WidgetDeepLinkParseResult,
  type WidgetSnapshotV1,
} from './types';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SAFE_CACHE_FILENAME_REGEX = /^[a-zA-Z0-9_-]{4,120}\.(png|webp|jpg|jpeg)$/;

const ALLOWED_BG_THEMES: ReadonlySet<WidgetBackgroundTheme> = new Set([
  'white',
  'cream',
  'blush',
  'lavender',
  'mint',
  'grid',
]);

export function sanitizeWidgetBackground(raw: string | null | undefined): WidgetBackgroundTheme {
  if (raw && ALLOWED_BG_THEMES.has(raw as WidgetBackgroundTheme)) {
    return raw as WidgetBackgroundTheme;
  }
  return 'cream';
}

/**
 * Ensures cached image filenames contain zero directory traversal segments.
 */
export function sanitizeCacheFileName(fileName: string | null | undefined): string | null {
  if (!fileName) return null;
  const trimmed = fileName.trim();
  if (!SAFE_CACHE_FILENAME_REGEX.test(trimmed)) return null;
  return trimmed;
}

export function buildWidgetCacheFileName(doodleId: string, revision: number): string {
  const safeId = doodleId.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 48);
  const safeRev = Math.max(0, Math.floor(revision));
  return `widget_${safeId}_r${safeRev}.png`;
}

export function createEmptyWidgetSnapshot(connectionId: string | null, revision = 0): WidgetSnapshotV1 {
  return {
    schemaVersion: 1,
    status: 'empty',
    connectionId,
    recipientId: null,
    doodleId: null,
    deliveryId: null,
    senderId: null,
    senderName: null,
    caption: null,
    backgroundTheme: 'cream',
    cachedImageFileName: null,
    deepLink: 'dooduo://home',
    revision,
    deliveredAt: null,
    isUnread: false,
    updatedAt: new Date().toISOString(),
    message: DOODUO_WIDGET_EMPTY_COPY,
  };
}

/**
 * Builds a zero-PII cleared snapshot for immediate cache purge on logout or
 * connection disconnect so unauthorized cached doodles never linger on the home screen.
 */
export function createClearedWidgetSnapshot(
  reason: 'signed_out' | 'disconnected',
  previousRevision = 0
): WidgetSnapshotV1 {
  return {
    schemaVersion: 1,
    status: reason,
    connectionId: null,
    recipientId: null,
    doodleId: null,
    deliveryId: null,
    senderId: null,
    senderName: null,
    caption: null,
    backgroundTheme: 'cream',
    cachedImageFileName: null,
    deepLink: 'dooduo://home',
    revision: Math.max(0, previousRevision) + 1,
    deliveredAt: null,
    isUnread: false,
    updatedAt: new Date().toISOString(),
    message:
      reason === 'disconnected'
        ? DOODUO_WIDGET_DISCONNECTED_COPY
        : DOODUO_WIDGET_SIGNED_OUT_COPY,
  };
}

export function createErrorWidgetSnapshot(
  message: string,
  previousSnapshot: WidgetSnapshotV1 | null
): WidgetSnapshotV1 {
  return {
    schemaVersion: 1,
    status: 'error',
    connectionId: previousSnapshot?.connectionId ?? null,
    recipientId: previousSnapshot?.recipientId ?? null,
    doodleId: null,
    deliveryId: null,
    senderId: null,
    senderName: null,
    caption: null,
    backgroundTheme: 'cream',
    cachedImageFileName: null,
    deepLink: 'dooduo://home',
    revision: previousSnapshot?.revision ?? 0,
    deliveredAt: null,
    isUnread: false,
    updatedAt: new Date().toISOString(),
    message,
  };
}

/**
 * Determines whether an incoming widget snapshot should replace the current cached snapshot.
 * Guarantees:
 *   1. Explicit security clears (`signed_out`, `disconnected`) ALWAYS apply immediately.
 *   2. Stale / out-of-order updates (lower revision or older deliveredAt for a different doodle)
 *      are strictly rejected so an older notification never overwrites a newer doodle.
 *   3. Same doodle with newly recovered cached image or updated read status is accepted.
 */
export function shouldApplyWidgetUpdate(
  current: WidgetSnapshotV1 | null,
  incoming: WidgetSnapshotV1
): { apply: boolean; reason: string } {
  if (!current) {
    return { apply: true, reason: 'initial_snapshot' };
  }

  // Security purges always win immediately regardless of timestamps
  if (incoming.status === 'signed_out' || incoming.status === 'disconnected') {
    return { apply: true, reason: `security_clear_${incoming.status}` };
  }

  // Switching to a new connection resets revision sequence cleanly
  if (
    current.connectionId &&
    incoming.connectionId &&
    current.connectionId !== incoming.connectionId
  ) {
    return { apply: true, reason: 'connection_changed' };
  }

  // Leaving a cleared or error state into a valid active state
  if (
    (current.status === 'signed_out' ||
      current.status === 'disconnected' ||
      current.status === 'error' ||
      current.status === 'empty') &&
    (incoming.status === 'ready' || incoming.status === 'image_missing')
  ) {
    return { apply: true, reason: 'activated_from_empty_or_cleared' };
  }

  // Same doodle: allow recovering a missing image or updating unread badge
  if (current.doodleId && incoming.doodleId && current.doodleId === incoming.doodleId) {
    if (incoming.revision < current.revision) {
      return { apply: false, reason: 'stale_revision_same_doodle' };
    }
    return { apply: true, reason: 'same_doodle_refresh' };
  }

  // Guard against out-of-order notifications delivering an older doodle
  if (current.deliveredAt && incoming.deliveredAt) {
    const currentMs = Date.parse(current.deliveredAt);
    const incomingMs = Date.parse(incoming.deliveredAt);
    if (!Number.isNaN(currentMs) && !Number.isNaN(incomingMs) && incomingMs < currentMs) {
      return { apply: false, reason: 'out_of_order_older_delivered_at' };
    }
  }

  if (incoming.revision < current.revision) {
    return { apply: false, reason: 'stale_revision' };
  }

  return { apply: true, reason: 'newer_update' };
}

/**
 * Converts a backend `get_latest_widget_state()` response into a safe WidgetSnapshotV1.
 * Enforces that the widget ONLY represents a doodle RECEIVED by `authenticatedUserId`
 * (never a doodle created by the local user).
 */
export function buildWidgetSnapshotFromBackend(params: {
  authenticatedUserId: string;
  response: BackendWidgetStateResponse;
  cachedImageFileName: string | null;
  previousRevision?: number;
}): WidgetSnapshotV1 {
  const { authenticatedUserId, response, cachedImageFileName, previousRevision = 0 } = params;

  if (response.status === 'disconnected') {
    return createClearedWidgetSnapshot('disconnected', previousRevision);
  }

  if (response.status === 'empty' || !response.widget) {
    return createEmptyWidgetSnapshot(response.connection_id ?? null, previousRevision);
  }

  const w = response.widget;

  // Hard invariant: widget only shows received doodles from partner, never own sent doodles
  if (w.recipient_id !== authenticatedUserId || w.sender_id === authenticatedUserId) {
    return createEmptyWidgetSnapshot(w.connection_id, Math.max(previousRevision, w.revision));
  }

  const safeImage = sanitizeCacheFileName(cachedImageFileName);
  const status = safeImage ? 'ready' : 'image_missing';

  return {
    schemaVersion: 1,
    status,
    connectionId: w.connection_id,
    recipientId: w.recipient_id,
    doodleId: w.latest_doodle_id,
    deliveryId: w.delivery_id,
    senderId: w.sender_id,
    senderName: w.sender_name.trim() || 'Your partner',
    caption: w.caption ? w.caption.slice(0, 120) : null,
    backgroundTheme: sanitizeWidgetBackground(w.background_theme),
    cachedImageFileName: safeImage,
    deepLink: `dooduo://doodle/${w.latest_doodle_id}`,
    revision: w.revision,
    deliveredAt: w.delivered_at,
    isUnread: w.is_unread,
    updatedAt: new Date().toISOString(),
    message: status === 'image_missing' ? DOODUO_WIDGET_IMAGE_MISSING_COPY : null,
  };
}

/**
 * Detects whether a short-lived private Storage signed URL has expired (or is within
 * a safety skew window) so the app requests a fresh signed URL before caching.
 */
export function isSignedUrlExpired(
  expiresAtIso: string | null | undefined,
  nowMs: number = Date.now(),
  skewMs = 15_000
): boolean {
  if (!expiresAtIso) return true;
  const expiresMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiresMs)) return true;
  return nowMs + skewMs >= expiresMs;
}

/**
 * Strictly parses and validates widget deep links (`dooduo://doodle/{uuid}` or `dooduo://home`).
 * Rejects non-dooduo schemes, path traversal, arbitrary query injection, and non-UUID doodle IDs.
 */
export function parseWidgetDeepLink(rawUrl: string): WidgetDeepLinkParseResult {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, reason: 'invalid_scheme' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith('dooduo://')) {
    return { valid: false, reason: 'invalid_scheme' };
  }

  // Strip query/hash fragments after path
  const withoutScheme = trimmed.slice('dooduo://'.length);
  const [pathOnly] = withoutScheme.split(/[?#]/);
  const segments = (pathOnly ?? '').split('/').filter(Boolean);

  if (segments.length === 1 && segments[0] === 'home') {
    return { valid: true, kind: 'home', normalizedUrl: 'dooduo://home' };
  }

  if (segments.length === 2 && segments[0] === 'doodle') {
    const candidateId = segments[1]!;
    if (!UUID_REGEX.test(candidateId)) {
      return { valid: false, reason: 'invalid_uuid' };
    }
    return {
      valid: true,
      kind: 'doodle',
      doodleId: candidateId.toLowerCase(),
      normalizedUrl: `dooduo://doodle/${candidateId.toLowerCase()}`,
    };
  }

  return { valid: false, reason: 'invalid_path' };
}

export function describeDeepLinkError(reason: AuthorizedDeepLinkReason): string {
  switch (reason) {
    case 'session_expired':
      return 'Your Dooduo session expired. Sign in again to open this doodle.';
    case 'invalid_id':
      return 'This doodle link is invalid.';
    case 'not_found':
      return 'This doodle is no longer available.';
    case 'private_doodle_forbidden':
      return 'Private doodles cannot be opened from home-screen widgets.';
    case 'disconnected_or_unauthorized':
      return 'This doodle belongs to a disconnected or unauthorized connection.';
    case 'unauthorized':
      return 'You do not have permission to view this doodle.';
    default:
      return 'Unable to open doodle.';
  }
}

// ============================================================================
// ISOLATED UNIT TEST HARNESS (NOT USED IN PRODUCTION RUNTIME)
// Models Android/iOS widget state updates, signed URL expiration recovery,
// out-of-order delivery rejection, history preservation, disconnect/logout
// cache purge, and deep-link authorization for automated `node:test` suites.
// ============================================================================

interface HarnessDoodle {
  id: string;
  connectionId: string;
  creatorId: string;
  recipientId: string;
  visibility: 'shared' | 'private';
  senderName: string;
  caption: string | null;
  previewStoragePath: string | null;
  backgroundTheme: WidgetBackgroundTheme;
  deliveredAt: string;
  revision: number;
}

export class InMemoryWidgetPipelineHarness {
  private activeConnections = new Map<string, [string, string]>();
  private doodles = new Map<string, HarnessDoodle>();
  private historyByRecipient = new Map<string, string[]>();
  private widgetSnapshots = new Map<string, WidgetSnapshotV1>();
  private cachedFilesByUser = new Map<string, Set<string>>();
  private signedUrlFetchCount = 0;

  pairUsers(connectionId: string, userA: string, userB: string): void {
    this.activeConnections.set(connectionId, [userA, userB]);
    if (!this.widgetSnapshots.has(userA)) {
      this.widgetSnapshots.set(userA, createEmptyWidgetSnapshot(connectionId, 0));
    }
    if (!this.widgetSnapshots.has(userB)) {
      this.widgetSnapshots.set(userB, createEmptyWidgetSnapshot(connectionId, 0));
    }
  }

  getWidgetSnapshot(userId: string): WidgetSnapshotV1 | null {
    return this.widgetSnapshots.get(userId) ?? null;
  }

  getCachedFiles(userId: string): string[] {
    return Array.from(this.cachedFilesByUser.get(userId) ?? []);
  }

  getRecipientHistory(userId: string): string[] {
    return [...(this.historyByRecipient.get(userId) ?? [])];
  }

  getSignedUrlFetchCount(): number {
    return this.signedUrlFetchCount;
  }

  recordDoodle(doodle: HarnessDoodle): void {
    this.doodles.set(doodle.id, doodle);
    if (doodle.visibility === 'shared') {
      const existing = this.historyByRecipient.get(doodle.recipientId) ?? [];
      if (!existing.includes(doodle.id)) {
        this.historyByRecipient.set(doodle.recipientId, [...existing, doodle.id]);
      }
    }
  }

  syncWidgetForUser(params: {
    userId: string;
    doodleId: string;
    signedUrlExpiresAt?: string | null;
    nowMs?: number;
    simulatePreviewDownloadOk?: boolean;
  }): { applied: boolean; reason: string; refreshedSignedUrl: boolean; snapshot: WidgetSnapshotV1 } {
    const {
      userId,
      doodleId,
      signedUrlExpiresAt = new Date(Date.now() + 300_000).toISOString(),
      nowMs = Date.now(),
      simulatePreviewDownloadOk = true,
    } = params;

    const current = this.widgetSnapshots.get(userId) ?? null;
    const doodle = this.doodles.get(doodleId);

    // Check active connection
    const activeConn = Array.from(this.activeConnections.entries()).find(([, pair]) =>
      pair.includes(userId)
    );
    if (!activeConn) {
      const cleared = this.purgeUserCache(userId, 'disconnected');
      return {
        applied: true,
        reason: 'disconnected',
        refreshedSignedUrl: false,
        snapshot: cleared,
      };
    }

    if (!doodle || doodle.visibility !== 'shared' || doodle.connectionId !== activeConn[0]) {
      const empty = createEmptyWidgetSnapshot(activeConn[0], current?.revision ?? 0);
      return {
        applied: false,
        reason: 'unauthorized_or_private_doodle',
        refreshedSignedUrl: false,
        snapshot: current ?? empty,
      };
    }

    // Never show local user's own sent doodle in their widget
    if (doodle.creatorId === userId || doodle.recipientId !== userId) {
      return {
        applied: false,
        reason: 'sender_doodle_ignored',
        refreshedSignedUrl: false,
        snapshot: current ?? createEmptyWidgetSnapshot(activeConn[0], 0),
      };
    }

    let refreshedSignedUrl = false;
    let cachedImageFileName: string | null = null;

    if (doodle.previewStoragePath) {
      if (isSignedUrlExpired(signedUrlExpiresAt, nowMs)) {
        this.signedUrlFetchCount += 1;
        refreshedSignedUrl = true;
      }
      if (simulatePreviewDownloadOk) {
        cachedImageFileName = buildWidgetCacheFileName(doodle.id, doodle.revision);
      }
    }

    const candidate = buildWidgetSnapshotFromBackend({
      authenticatedUserId: userId,
      response: {
        status: 'ready',
        connection_id: doodle.connectionId,
        widget: {
          connection_id: doodle.connectionId,
          recipient_id: doodle.recipientId,
          latest_doodle_id: doodle.id,
          delivery_id: `del-${doodle.id}`,
          sender_id: doodle.creatorId,
          sender_name: doodle.senderName,
          preview_storage_path: doodle.previewStoragePath,
          background_theme: doodle.backgroundTheme,
          caption: doodle.caption,
          deep_link: `dooduo://doodle/${doodle.id}`,
          revision: doodle.revision,
          delivered_at: doodle.deliveredAt,
          is_unread: true,
        },
      },
      cachedImageFileName,
      previousRevision: current?.revision ?? 0,
    });

    const decision = shouldApplyWidgetUpdate(current, candidate);
    if (!decision.apply) {
      return {
        applied: false,
        reason: decision.reason,
        refreshedSignedUrl,
        snapshot: current!,
      };
    }

    this.widgetSnapshots.set(userId, candidate);
    if (cachedImageFileName) {
      const files = this.cachedFilesByUser.get(userId) ?? new Set<string>();
      files.clear(); // Keep only latest preview file in widget cache
      files.add(cachedImageFileName);
      this.cachedFilesByUser.set(userId, files);
    }

    return {
      applied: true,
      reason: decision.reason,
      refreshedSignedUrl,
      snapshot: candidate,
    };
  }

  disconnectConnection(connectionId: string): void {
    const pair = this.activeConnections.get(connectionId);
    this.activeConnections.delete(connectionId);
    if (pair) {
      this.purgeUserCache(pair[0], 'disconnected');
      this.purgeUserCache(pair[1], 'disconnected');
    }
  }

  purgeUserCache(userId: string, reason: 'signed_out' | 'disconnected'): WidgetSnapshotV1 {
    const prevRev = this.widgetSnapshots.get(userId)?.revision ?? 0;
    const cleared = createClearedWidgetSnapshot(reason, prevRev);
    this.widgetSnapshots.set(userId, cleared);
    this.cachedFilesByUser.set(userId, new Set());
    return cleared;
  }

  resolveDeepLink(params: {
    authenticatedUserId: string | null;
    rawUrl: string;
  }): { authorized: boolean; reason: AuthorizedDeepLinkReason; doodleId: string | null } {
    const parsed = parseWidgetDeepLink(params.rawUrl);
    if (!parsed.valid || parsed.kind !== 'doodle') {
      return { authorized: false, reason: 'invalid_id', doodleId: null };
    }
    if (!params.authenticatedUserId) {
      return { authorized: false, reason: 'session_expired', doodleId: null };
    }
    const doodle = this.doodles.get(parsed.doodleId);
    if (!doodle) {
      return { authorized: false, reason: 'not_found', doodleId: null };
    }
    if (doodle.visibility !== 'shared') {
      return { authorized: false, reason: 'private_doodle_forbidden', doodleId: null };
    }
    const pair = this.activeConnections.get(doodle.connectionId);
    if (!pair || !pair.includes(params.authenticatedUserId)) {
      return { authorized: false, reason: 'disconnected_or_unauthorized', doodleId: null };
    }
    return { authorized: true, reason: 'ok', doodleId: doodle.id };
  }
}

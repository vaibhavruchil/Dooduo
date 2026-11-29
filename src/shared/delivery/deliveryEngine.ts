import type { CanvasVisibility, DevicePlatform } from '../types/database';
import { generateUuid } from '../drawing/drawingEngine';
import {
  DELIVERY_STATUS_DEFINITIONS,
  type DeliveryAttemptRecord,
  type DoodleDeliveryStatus,
  type NotificationDispatchRecord,
  type PushNotificationCopy,
  type ReceivedDoodleItem,
} from './types';

export const DEFAULT_PUSH_NOTIFICATION_TITLE = 'Dooduo';
export const DEFAULT_PUSH_NOTIFICATION_BODY = 'You received a little surprise on Dooduo.';

const ALLOWED_TRANSITIONS: Record<DoodleDeliveryStatus, readonly DoodleDeliveryStatus[]> = {
  draft: ['queued'],
  queued: ['processing', 'failed'],
  processing: ['delivered', 'failed'],
  delivered: ['viewed'],
  viewed: ['viewed'], // Idempotent repeat opens
  failed: ['queued', 'processing'], // Safe retry
};

export function isValidDeliveryTransition(
  from: DoodleDeliveryStatus,
  to: DoodleDeliveryStatus
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function describeDeliveryStatus(status: DoodleDeliveryStatus): {
  label: string;
  meaning: string;
  impliesOsPushDisplayed: false;
} {
  const def = DELIVERY_STATUS_DEFINITIONS[status];
  return {
    label: def.label,
    meaning: def.meaning,
    impliesOsPushDisplayed: false,
  };
}

/**
 * Generates privacy-preserving push notification copy.
 * Default notifications NEVER expose doodle captions, strokes, or private URLs.
 */
export function buildPrivacySafeNotificationCopy(params: {
  doodleId: string;
  senderName?: string | null;
  allowLockScreenPreview?: boolean;
}): PushNotificationCopy {
  const safeSender = params.senderName?.trim();
  const body =
    params.allowLockScreenPreview && safeSender
      ? `${safeSender} sent you a new doodle on Dooduo.`
      : DEFAULT_PUSH_NOTIFICATION_BODY;

  return {
    title: DEFAULT_PUSH_NOTIFICATION_TITLE,
    body,
    deepLink: `dooduo://doodle/${params.doodleId}`,
    containsDoodleContent: false,
  };
}

/**
 * Evaluates quiet hours (including overnight windows such as 22:00 -> 07:00)
 * inside the recipient's IANA timezone.
 */
export function isWithinQuietHours(
  nowUtc: Date,
  timezone: string,
  quietStart: string | null,
  quietEnd: string | null
): boolean {
  if (!quietStart || !quietEnd) return false;
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(nowUtc);
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const currentMin = hour * 60 + minute;

    const [sh, sm] = quietStart.split(':').map(Number);
    const [eh, em] = quietEnd.split(':').map(Number);
    if (!Number.isFinite(sh) || !Number.isFinite(eh)) return false;

    const startMin = (sh ?? 0) * 60 + (sm ?? 0);
    const endMin = (eh ?? 0) * 60 + (em ?? 0);
    if (startMin === endMin) return false;

    if (startMin < endMin) {
      return currentMin >= startMin && currentMin < endMin;
    }
    return currentMin >= startMin || currentMin < endMin;
  } catch {
    return false;
  }
}

/**
 * Reconciles Realtime events and DB catch-up refreshes without duplicates or
 * overwriting historical doodles. Returns sorted history + latest pointer + unread count.
 */
export function reconcileInboxItems(
  existing: readonly ReceivedDoodleItem[],
  incoming: readonly ReceivedDoodleItem[]
): {
  items: ReceivedDoodleItem[];
  latestDoodle: ReceivedDoodleItem | null;
  unreadCount: number;
} {
  const byDeliveryId = new Map<string, ReceivedDoodleItem>();

  for (const item of existing) {
    byDeliveryId.set(item.deliveryId, item);
  }

  for (const next of incoming) {
    const prev = byDeliveryId.get(next.deliveryId);
    if (!prev) {
      byDeliveryId.set(next.deliveryId, next);
    } else {
      // Never regress 'viewed' back to 'delivered' on stale Realtime event
      const keepViewed = prev.status === 'viewed' && next.status === 'delivered';
      byDeliveryId.set(next.deliveryId, {
        ...prev,
        ...next,
        status: keepViewed ? 'viewed' : next.status,
        viewedAt: prev.viewedAt ?? next.viewedAt,
      });
    }
  }

  const items = Array.from(byDeliveryId.values()).sort((a, b) => {
    const tA = a.deliveredAt ?? a.createdAt;
    const tB = b.deliveredAt ?? b.createdAt;
    if (tA !== tB) return tB.localeCompare(tA);
    return b.deliveryId.localeCompare(a.deliveryId);
  });

  const unreadCount = items.filter((item) => item.status === 'delivered' && !item.viewedAt).length;

  return {
    items,
    latestDoodle: items[0] ?? null,
    unreadCount,
  };
}

// ============================================================================
// ISOLATED UNIT-TEST HARNESS (Mocked In-Memory Engine for Automated Testing)
// Explicitly labeled as a unit-test harness mirroring PostgreSQL Migration 005
// invariants — NEVER used as a runtime backend substitute.
// ============================================================================

export interface SimulatedConnection {
  id: string;
  status: 'pending' | 'active' | 'disconnected';
  memberIds: [string, string] | [string];
}

export interface SimulatedCanvas {
  id: string;
  ownerId: string;
  connectionId: string | null;
  visibility: CanvasVisibility;
}

export interface SimulatedDeviceToken {
  id: string;
  userId: string;
  platform: DevicePlatform;
  pushToken: string;
  isActive: boolean;
}

export interface SimulatedDeliveryRecord {
  id: string;
  doodleId: string;
  connectionId: string;
  senderId: string;
  recipientId: string;
  clientOperationId: string;
  status: DoodleDeliveryStatus;
  attemptCount: number;
  queuedAt: string;
  processingStartedAt: string | null;
  deliveredAt: string | null;
  viewedAt: string | null;
  failureReason: string | null;
}

export interface SimulatedSendResult {
  ok: boolean;
  code?:
    | 'UNAUTHENTICATED'
    | 'PRIVATE_DOODLE_REJECTED'
    | 'UNAUTHORIZED_RECIPIENT'
    | 'SELF_DELIVERY_REJECTED'
    | 'CONNECTION_DISCONNECTED'
    | 'CANVAS_UNAUTHORIZED'
    | 'DELIVERY_FAILED';
  error?: string;
  idempotentReplay?: boolean;
  delivery?: SimulatedDeliveryRecord;
}

/**
 * Isolated unit-test simulator verifying Phase 4 delivery invariants, status
 * transitions, retries, and notification deduplication.
 */
export class InMemoryDeliveryTestHarness {
  public connections = new Map<string, SimulatedConnection>();
  public canvases = new Map<string, SimulatedCanvas>();
  public deliveries = new Map<string, SimulatedDeliveryRecord>();
  public attempts: DeliveryAttemptRecord[] = [];
  public deviceTokens = new Map<string, SimulatedDeviceToken>();
  public dispatches = new Map<string, NotificationDispatchRecord>();
  public latestWidgetDoodleByRecipient = new Map<string, string>();
  public doodleHistory: string[] = [];

  private bySenderOp = new Map<string, string>();

  sendSharedDoodle(params: {
    authenticatedSenderId: string | null;
    canvasSessionId: string;
    clientOperationId: string;
    requestedRecipientId?: string; // Must be rejected if client attempts to override recipient
    simulateTransientFailure?: boolean;
    nowIso?: string;
  }): SimulatedSendResult {
    const now = params.nowIso ?? new Date().toISOString();

    if (!params.authenticatedSenderId) {
      return { ok: false, code: 'UNAUTHENTICATED', error: 'Authentication required.' };
    }

    const opKey = `${params.authenticatedSenderId}:${params.clientOperationId}`;
    const existingDeliveryId = this.bySenderOp.get(opKey);
    if (existingDeliveryId) {
      const existing = this.deliveries.get(existingDeliveryId)!;
      if (existing.status !== 'failed') {
        return { ok: true, idempotentReplay: true, delivery: existing };
      }
      // Safe retry of previously failed delivery without creating a duplicate row
      existing.status = 'queued';
      existing.attemptCount += 1;
      existing.status = 'processing';
      existing.processingStartedAt = now;
      if (params.simulateTransientFailure) {
        existing.status = 'failed';
        existing.failureReason = 'Transient backend error during retry';
        this.attempts.push({
          id: generateUuid(),
          deliveryId: existing.id,
          attemptNumber: existing.attemptCount,
          status: 'failed',
          errorCode: 'TRANSIENT_RETRY_FAIL',
          errorMessage: existing.failureReason,
          createdAt: now,
        });
        return { ok: false, code: 'DELIVERY_FAILED', error: existing.failureReason, delivery: existing };
      }
      existing.status = 'delivered';
      existing.deliveredAt = now;
      existing.failureReason = null;
      this.attempts.push({
        id: generateUuid(),
        deliveryId: existing.id,
        attemptNumber: existing.attemptCount,
        status: 'delivered',
        errorCode: null,
        errorMessage: null,
        createdAt: now,
      });
      this.latestWidgetDoodleByRecipient.set(existing.recipientId, existing.doodleId);
      return { ok: true, idempotentReplay: false, delivery: existing };
    }

    const canvas = this.canvases.get(params.canvasSessionId);
    if (!canvas) {
      return { ok: false, code: 'CANVAS_UNAUTHORIZED', error: 'Canvas session not found.' };
    }

    if (canvas.visibility === 'private') {
      return {
        ok: false,
        code: 'PRIVATE_DOODLE_REJECTED',
        error: 'Private doodles cannot be delivered.',
      };
    }

    const connection = canvas.connectionId ? this.connections.get(canvas.connectionId) : undefined;
    if (!connection || connection.status !== 'active') {
      return {
        ok: false,
        code: 'CONNECTION_DISCONNECTED',
        error: 'Active two-person connection required.',
      };
    }

    if (!connection.memberIds.includes(params.authenticatedSenderId)) {
      return {
        ok: false,
        code: 'CANVAS_UNAUTHORIZED',
        error: 'Sender is not a member of this shared canvas connection.',
      };
    }

    const recipientId = connection.memberIds.find((id) => id !== params.authenticatedSenderId);
    if (!recipientId) {
      return {
        ok: false,
        code: 'CONNECTION_DISCONNECTED',
        error: 'No active partner found in connection.',
      };
    }

    if (params.requestedRecipientId && params.requestedRecipientId === params.authenticatedSenderId) {
      return {
        ok: false,
        code: 'SELF_DELIVERY_REJECTED',
        error: 'Self-delivery is strictly prohibited.',
      };
    }

    if (params.requestedRecipientId && params.requestedRecipientId !== recipientId) {
      return {
        ok: false,
        code: 'UNAUTHORIZED_RECIPIENT',
        error: 'Clients cannot assign arbitrary recipients outside the active connection.',
      };
    }

    const doodleId = generateUuid();
    const delivery: SimulatedDeliveryRecord = {
      id: generateUuid(),
      doodleId,
      connectionId: connection.id,
      senderId: params.authenticatedSenderId,
      recipientId,
      clientOperationId: params.clientOperationId,
      status: 'queued',
      attemptCount: 1,
      queuedAt: now,
      processingStartedAt: now,
      deliveredAt: null,
      viewedAt: null,
      failureReason: null,
    };

    delivery.status = 'processing';

    this.deliveries.set(delivery.id, delivery);
    this.bySenderOp.set(opKey, delivery.id);
    this.doodleHistory.push(doodleId);

    if (params.simulateTransientFailure) {
      delivery.status = 'failed';
      delivery.failureReason = 'Simulated network/database error';
      this.attempts.push({
        id: generateUuid(),
        deliveryId: delivery.id,
        attemptNumber: 1,
        status: 'failed',
        errorCode: 'SIMULATED_FAILURE',
        errorMessage: delivery.failureReason,
        createdAt: now,
      });
      return { ok: false, code: 'DELIVERY_FAILED', error: delivery.failureReason, delivery };
    }

    delivery.status = 'delivered';
    delivery.deliveredAt = now;
    this.attempts.push({
      id: generateUuid(),
      deliveryId: delivery.id,
      attemptNumber: 1,
      status: 'delivered',
      errorCode: null,
      errorMessage: null,
      createdAt: now,
    });
    this.latestWidgetDoodleByRecipient.set(recipientId, doodleId);

    return { ok: true, idempotentReplay: false, delivery };
  }

  markViewed(deliveryId: string, actorUserId: string, nowIso?: string): {
    ok: boolean;
    error?: string;
    delivery?: SimulatedDeliveryRecord;
    alreadyViewed?: boolean;
  } {
    const delivery = this.deliveries.get(deliveryId);
    if (!delivery) return { ok: false, error: 'Delivery not found.' };
    if (delivery.recipientId !== actorUserId) {
      return { ok: false, error: 'Only the recipient can mark a doodle as viewed.' };
    }
    const connection = this.connections.get(delivery.connectionId);
    if (!connection || connection.status !== 'active') {
      return { ok: false, error: 'Connection is no longer active.' };
    }
    const alreadyViewed = delivery.status === 'viewed';
    delivery.status = 'viewed';
    delivery.viewedAt = delivery.viewedAt ?? (nowIso ?? new Date().toISOString());
    return { ok: true, delivery, alreadyViewed };
  }

  dispatchNotificationsForDelivery(
    deliveryId: string,
    options?: { invalidTokenIds?: string[] }
  ): { sent: number; skippedDuplicates: number; deactivatedTokens: number } {
    const delivery = this.deliveries.get(deliveryId);
    if (!delivery || delivery.status === 'failed') {
      return { sent: 0, skippedDuplicates: 0, deactivatedTokens: 0 };
    }

    let sent = 0;
    let skippedDuplicates = 0;
    let deactivatedTokens = 0;
    const invalidSet = new Set(options?.invalidTokenIds ?? []);

    for (const token of this.deviceTokens.values()) {
      if (token.userId !== delivery.recipientId || !token.isActive) continue;
      const dedupeKey = `doodle:${delivery.id}:device:${token.id}`;
      const existing = this.dispatches.get(dedupeKey);
      if (existing && existing.providerStatus === 'sent') {
        skippedDuplicates += 1;
        continue;
      }

      if (invalidSet.has(token.id)) {
        token.isActive = false;
        deactivatedTokens += 1;
        this.dispatches.set(dedupeKey, {
          id: existing?.id ?? generateUuid(),
          notificationId: `notif:${delivery.id}`,
          deliveryId: delivery.id,
          recipientId: delivery.recipientId,
          deviceTokenId: token.id,
          platform: token.platform,
          dedupeKey,
          providerStatus: 'token_invalid',
          attemptCount: (existing?.attemptCount ?? 0) + 1,
          errorCode: 'UNREGISTERED',
        });
        continue;
      }

      this.dispatches.set(dedupeKey, {
        id: existing?.id ?? generateUuid(),
        notificationId: `notif:${delivery.id}`,
        deliveryId: delivery.id,
        recipientId: delivery.recipientId,
        deviceTokenId: token.id,
        platform: token.platform,
        dedupeKey,
        providerStatus: 'sent',
        attemptCount: (existing?.attemptCount ?? 0) + 1,
        errorCode: null,
      });
      sent += 1;
    }

    return { sent, skippedDuplicates, deactivatedTokens };
  }
}

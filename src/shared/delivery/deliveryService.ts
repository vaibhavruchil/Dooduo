import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseBundle } from '../lib/supabase';
import type { ServiceResult } from '../lib/authService';
import type { DevicePlatform, DoodleRow } from '../types/database';
import type { DrawingDocumentV1 } from '../drawing/types';
import { serializeDrawingDocument } from '../drawing/drawingEngine';
import type { DoodleDeliveryStatus, ReceivedDoodleItem } from './types';

function unconfiguredError<T>(): ServiceResult<T> {
  const { statusMessage } = getSupabaseBundle();
  return {
    ok: false,
    code: 'SUPABASE_NOT_CONFIGURED',
    error: `${statusMessage} Real doodle delivery, inbox sync, and push dispatch require a connected Supabase project.`,
  };
}

export interface SendDoodlePipelineResponse {
  idempotentReplay: boolean;
  doodle: DoodleRow;
  deliveryId: string;
  deliveryStatus: DoodleDeliveryStatus;
  recipientId: string;
  pushDispatchStatus: 'dispatched' | 'deferred_or_unconfigured';
  pushWarning?: string;
}

/**
 * Full Phase 4 send pipeline:
 * 1. Validates non-private visibility locally (backend enforces authoritatively)
 * 2. Invokes atomic `send_shared_doodle` RPC (never sends client recipient_id)
 * 3. Triggers `send-doodle-push` Edge Function for FCM/APNs dispatch
 */
export async function sendSharedDoodleViaBackend(params: {
  canvasSessionId: string;
  document: DrawingDocumentV1;
  clientOperationId: string;
  caption?: string | null;
  replyToDoodleId?: string | null;
  previewStoragePath?: string | null;
}): Promise<ServiceResult<SendDoodlePipelineResponse>> {
  if (params.document.visibility === 'private') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      error: 'Private doodles cannot be sent. Switch to Shared Canvas first.',
    };
  }

  const activeStrokeCount = params.document.strokes.filter((s) => !s.isUndone).length;
  if (activeStrokeCount === 0) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      error: 'Draw at least one stroke before sending a doodle.',
    };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const {
    data: { session },
    error: sessionError,
  } = await client.auth.getSession();

  if (sessionError || !session) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: 'Your session has expired. Sign in again—your draft is still safely preserved.',
    };
  }

  const serialized = serializeDrawingDocument(params.document);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('send_shared_doodle', {
    p_canvas_session_id: params.canvasSessionId,
    p_client_operation_id: params.clientOperationId,
    p_vector_payload: JSON.parse(serialized),
    p_caption: params.caption ?? null,
    p_reply_to_doodle_id: params.replyToDoodleId ?? null,
    p_preview_storage_path: params.previewStoragePath ?? null,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not deliver doodle. Your draft remains saved safely.',
    };
  }

  const payload = data as {
    idempotent_replay: boolean;
    doodle: DoodleRow;
    delivery: { id: string; status: DoodleDeliveryStatus; recipient_id: string };
  };

  // Trigger Edge Function for FCM / APNs dispatch without blocking inbox delivery status
  let pushDispatchStatus: 'dispatched' | 'deferred_or_unconfigured' = 'dispatched';
  let pushWarning: string | undefined;

  try {
    const { error: fnError } = await client.functions.invoke('send-doodle-push', {
      body: { delivery_id: payload.delivery.id },
    });
    if (fnError) {
      pushDispatchStatus = 'deferred_or_unconfigured';
      pushWarning =
        'Doodle delivered to inbox, but push notification dispatch is pending provider configuration.';
    }
  } catch {
    pushDispatchStatus = 'deferred_or_unconfigured';
    pushWarning =
      'Doodle delivered to inbox, but push notification dispatch could not be reached right now.';
  }

  return {
    ok: true,
    data: {
      idempotentReplay: payload.idempotent_replay,
      doodle: payload.doodle,
      deliveryId: payload.delivery.id,
      deliveryStatus: payload.delivery.status,
      recipientId: payload.delivery.recipient_id,
      pushDispatchStatus,
      pushWarning,
    },
  };
}

interface RawInboxRow {
  delivery_id: string;
  doodle_id: string;
  connection_id: string;
  sender_id: string;
  sender_name: string;
  sender_avatar_path: string | null;
  recipient_id: string;
  status: DoodleDeliveryStatus;
  caption: string | null;
  vector_payload: Record<string, unknown>;
  preview_storage_path: string | null;
  reply_to_doodle_id: string | null;
  delivered_at: string | null;
  viewed_at: string | null;
  created_at: string;
}

export async function fetchRecipientInbox(options?: {
  limit?: number;
  before?: string | null;
}): Promise<ServiceResult<{ unreadCount: number; items: ReceivedDoodleItem[] }>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('get_recipient_inbox', {
    p_limit: options?.limit ?? 30,
    p_before: options?.before ?? null,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not load received doodles.',
    };
  }

  const parsed = data as { unread_count: number; items: RawInboxRow[] };
  const items: ReceivedDoodleItem[] = (parsed.items ?? []).map((row) => ({
    deliveryId: row.delivery_id,
    doodleId: row.doodle_id,
    connectionId: row.connection_id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    senderAvatarPath: row.sender_avatar_path,
    recipientId: row.recipient_id,
    status: row.status,
    caption: row.caption,
    vectorPayload: row.vector_payload ?? {},
    previewStoragePath: row.preview_storage_path,
    replyToDoodleId: row.reply_to_doodle_id,
    deliveredAt: row.delivered_at,
    viewedAt: row.viewed_at,
    createdAt: row.created_at,
  }));

  return {
    ok: true,
    data: {
      unreadCount: parsed.unread_count ?? 0,
      items,
    },
  };
}

export async function markReceivedDoodleViewed(
  deliveryId: string
): Promise<ServiceResult<{ deliveryId: string; viewedAt: string; alreadyViewed: boolean }>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('mark_doodle_viewed', {
    p_delivery_id: deliveryId,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not mark doodle as viewed.',
    };
  }

  const res = data as {
    delivery: { id: string; viewed_at: string };
    already_viewed: boolean;
  };

  return {
    ok: true,
    data: {
      deliveryId: res.delivery.id,
      viewedAt: res.delivery.viewed_at,
      alreadyViewed: Boolean(res.already_viewed),
    },
  };
}

/**
 * Retrieves a short-lived authorized signed URL from the private `doodles` bucket.
 * Never exposes public URLs for private doodle previews.
 */
export async function getAuthorizedDoodlePreviewUrl(
  storagePath: string,
  expiresInSeconds = 300
): Promise<ServiceResult<{ signedUrl: string }>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  const { data, error } = await client.storage
    .from('doodles')
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    return {
      ok: false,
      code: 'STORAGE_ERROR',
      error: error?.message ?? 'Preview image unavailable; falling back to vector reconstruction.',
    };
  }

  return { ok: true, data: { signedUrl: data.signedUrl } };
}

export async function registerDevicePushToken(params: {
  platform: DevicePlatform;
  pushToken: string;
  deviceLabel?: string;
}): Promise<ServiceResult<{ id: string }>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('register_device_push_token', {
    p_platform: params.platform,
    p_push_token: params.pushToken,
    p_device_label: params.deviceLabel ?? null,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not register push token.',
    };
  }

  return { ok: true, data: { id: (data as { id: string }).id } };
}

export async function deactivateDevicePushToken(
  pushToken: string
): Promise<ServiceResult<{ deactivated: boolean }>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('deactivate_device_push_token', {
    p_push_token: pushToken,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not deactivate push token.',
    };
  }

  return { ok: true, data: data as { deactivated: boolean } };
}

/**
 * Subscribes to recipient doodle deliveries via Supabase Realtime AND triggers
 * a full database refresh upon subscribe/reconnect so missed events are always
 * recovered cleanly without relying solely on a persistent WebSocket.
 */
export function subscribeToRecipientInbox(params: {
  recipientUserId: string;
  onSyncRequired: () => void;
  onStatusChange?: (status: string) => void;
}): () => void {
  const { client } = getSupabaseBundle();
  if (!client) return () => {};

  const channel: RealtimeChannel = client
    .channel(`dooduo-inbox-${params.recipientUserId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'doodle_deliveries',
        filter: `recipient_id=eq.${params.recipientUserId}`,
      },
      () => {
        params.onSyncRequired();
      }
    )
    .subscribe((status) => {
      params.onStatusChange?.(status);
      // Always refresh from PostgreSQL once subscribed or reconnected to recover missed events
      if (status === 'SUBSCRIBED') {
        params.onSyncRequired();
      }
    });

  return () => {
    void client.removeChannel(channel);
  };
}

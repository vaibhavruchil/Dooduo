import type { DevicePlatform } from '../types/database';

/**
 * Exact Phase 4 delivery status lifecycle.
 *
 * CRITICAL DISTINCTION:
 * - 'delivered' means the backend has accepted the delivery for the recipient
 *   and the doodle is available in their inbox. It does NOT imply that an OS
 *   push notification banner was rendered on the recipient's phone.
 */
export type DoodleDeliveryStatus =
  | 'draft'
  | 'queued'
  | 'processing'
  | 'delivered'
  | 'viewed'
  | 'failed';

export interface DeliveryStatusMetadata {
  status: DoodleDeliveryStatus;
  label: string;
  meaning: string;
  impliesOsPushDisplayed: false;
}

export const DELIVERY_STATUS_DEFINITIONS: Record<DoodleDeliveryStatus, DeliveryStatusMetadata> = {
  draft: {
    status: 'draft',
    label: 'Draft',
    meaning: 'Saved on device or in canvas studio; not submitted for delivery.',
    impliesOsPushDisplayed: false,
  },
  queued: {
    status: 'queued',
    label: 'Queued',
    meaning: 'Waiting for network synchronization and backend handoff.',
    impliesOsPushDisplayed: false,
  },
  processing: {
    status: 'processing',
    label: 'Processing',
    meaning: 'Backend is validating membership, saving the doodle, and creating the delivery record.',
    impliesOsPushDisplayed: false,
  },
  delivered: {
    status: 'delivered',
    label: 'Delivered',
    meaning:
      'Backend accepted the delivery and placed the doodle in the recipient inbox (does not guarantee OS push display).',
    impliesOsPushDisplayed: false,
  },
  viewed: {
    status: 'viewed',
    label: 'Viewed',
    meaning: 'The recipient opened and revealed the doodle in Dooduo.',
    impliesOsPushDisplayed: false,
  },
  failed: {
    status: 'failed',
    label: 'Failed',
    meaning: 'Delivery attempt failed; the doodle remains safely preserved for retry.',
    impliesOsPushDisplayed: false,
  },
};

export interface ReceivedDoodleItem {
  deliveryId: string;
  doodleId: string;
  connectionId: string;
  senderId: string;
  senderName: string;
  senderAvatarPath: string | null;
  recipientId: string;
  status: DoodleDeliveryStatus;
  caption: string | null;
  vectorPayload: Record<string, unknown>;
  previewStoragePath: string | null;
  replyToDoodleId: string | null;
  deliveredAt: string | null;
  viewedAt: string | null;
  createdAt: string;
}

export interface DeliveryAttemptRecord {
  id: string;
  deliveryId: string;
  attemptNumber: number;
  status: DoodleDeliveryStatus;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export type NotificationDispatchStatus =
  | 'pending'
  | 'sent'
  | 'suppressed_quiet_hours'
  | 'suppressed_disabled'
  | 'token_invalid'
  | 'failed';

export interface NotificationDispatchRecord {
  id: string;
  notificationId: string;
  deliveryId: string;
  recipientId: string;
  deviceTokenId: string;
  platform: DevicePlatform;
  dedupeKey: string;
  providerStatus: NotificationDispatchStatus;
  attemptCount: number;
  errorCode: string | null;
}

export interface PushNotificationCopy {
  title: string;
  body: string;
  deepLink: string;
  containsDoodleContent: false;
}

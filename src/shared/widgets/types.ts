export type WidgetStatus =
  | 'empty'
  | 'ready'
  | 'image_missing'
  | 'disconnected'
  | 'signed_out'
  | 'error';

export type WidgetSizeClass = 'small' | 'medium' | 'large';

export type WidgetBackgroundTheme =
  | 'white'
  | 'cream'
  | 'blush'
  | 'lavender'
  | 'mint'
  | 'grid';

/**
 * Canonical JSON contract shared between:
 *   1. Expo React Native app (`mobile/src/lib/widgetSync.ts`)
 *   2. Native Android Jetpack Glance widget (`DooduoWidgetData.kt`)
 *   3. Native iOS WidgetKit extension (`DooduoWidgetData.swift` via group.com.dooduo.shared)
 *
 * Security invariant: NEVER contains service-role keys, auth tokens,
 * signed URLs with embedded credentials, or private doodle content.
 */
export interface WidgetSnapshotV1 {
  schemaVersion: 1;
  status: WidgetStatus;
  connectionId: string | null;
  recipientId: string | null;
  doodleId: string | null;
  deliveryId: string | null;
  senderId: string | null;
  senderName: string | null;
  caption: string | null;
  backgroundTheme: WidgetBackgroundTheme;
  /** Filename inside the app-private / App Group widget cache directory (never a raw path or remote URL) */
  cachedImageFileName: string | null;
  deepLink: string;
  revision: number;
  deliveredAt: string | null;
  isUnread: boolean;
  updatedAt: string;
  message: string | null;
}

export interface BackendWidgetStateResponse {
  status: 'disconnected' | 'empty' | 'ready';
  connection_id?: string | null;
  widget: {
    connection_id: string;
    recipient_id: string;
    latest_doodle_id: string;
    delivery_id: string | null;
    sender_id: string;
    sender_name: string;
    preview_storage_path: string | null;
    background_theme: string | null;
    caption: string | null;
    deep_link: string;
    revision: number;
    delivered_at: string;
    is_unread: boolean;
  } | null;
}

export type WidgetDeepLinkParseResult =
  | { valid: true; kind: 'doodle'; doodleId: string; normalizedUrl: string }
  | { valid: true; kind: 'home'; normalizedUrl: string }
  | { valid: false; reason: 'invalid_scheme' | 'invalid_path' | 'invalid_uuid' };

export type AuthorizedDeepLinkReason =
  | 'ok'
  | 'session_expired'
  | 'invalid_id'
  | 'not_found'
  | 'private_doodle_forbidden'
  | 'disconnected_or_unauthorized'
  | 'unauthorized';

export interface WidgetSizeSpec {
  id: WidgetSizeClass;
  label: string;
  androidCells: string;
  iosFamily: 'systemSmall' | 'systemMedium' | 'systemLarge';
  showsCaption: boolean;
  showsTimestamp: boolean;
  showsQuickHint: boolean;
}

export const WIDGET_SIZE_SPECS: readonly WidgetSizeSpec[] = [
  {
    id: 'small',
    label: 'Small',
    androidCells: '2×2 cells',
    iosFamily: 'systemSmall',
    showsCaption: false,
    showsTimestamp: false,
    showsQuickHint: false,
  },
  {
    id: 'medium',
    label: 'Medium',
    androidCells: '4×2 cells',
    iosFamily: 'systemMedium',
    showsCaption: true,
    showsTimestamp: true,
    showsQuickHint: false,
  },
  {
    id: 'large',
    label: 'Large',
    androidCells: '4×4 cells',
    iosFamily: 'systemLarge',
    showsCaption: true,
    showsTimestamp: true,
    showsQuickHint: true,
  },
];

export const DOODUO_IOS_APP_GROUP = 'group.com.dooduo.shared';
export const DOODUO_WIDGET_KIND_IOS = 'DooduoLatestDoodleWidget';
export const DOODUO_WIDGET_EMPTY_COPY = 'A little space waiting for a little surprise.';
export const DOODUO_WIDGET_DISCONNECTED_COPY =
  'Connect with your person in Dooduo to share doodles here.';
export const DOODUO_WIDGET_SIGNED_OUT_COPY = 'Sign in to Dooduo to view your private space.';
export const DOODUO_WIDGET_IMAGE_MISSING_COPY = 'Tap to open and view this doodle inside Dooduo.';

export type ConnectionStatus = 'pending' | 'active' | 'disconnected';
export type ConnectionMemberRole = 'initiator' | 'partner';
export type InvitationStatus = 'pending' | 'accepted' | 'rejected' | 'expired' | 'revoked';
export type CanvasVisibility = 'shared' | 'private';
export type DeliveryStatus =
  | 'draft'
  | 'queued'
  | 'processing'
  | 'pending'
  | 'delivered'
  | 'viewed'
  | 'failed';
export type MemoryType = 'doodle' | 'photo' | 'date_milestone' | 'note';
export type ActivityType =
  | 'doodle_sent'
  | 'prompt_responded'
  | 'memory_saved'
  | 'challenge_completed'
  | 'photo_shared';
export type NotificationType =
  | 'new_doodle'
  | 'new_photo'
  | 'new_memory'
  | 'daily_prompt'
  | 'challenge_response'
  | 'shared_event'
  | 'streak_reminder'
  | 'invitation';
export type DevicePlatform = 'ios' | 'android';

export interface ProfileRow {
  id: string;
  display_name: string;
  avatar_storage_path: string | null;
  bio: string | null;
  timezone: string;
  theme_preference: 'light' | 'dark' | 'system';
  reduced_motion: boolean;
  push_notifications_enabled: boolean;
  streak_reminders_enabled: boolean;
  lock_screen_preview_enabled: boolean;
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConnectionRow {
  id: string;
  status: ConnectionStatus;
  connection_timezone: string;
  anniversary_date: string | null;
  paired_at: string | null;
  disconnected_at: string | null;
  disconnected_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConnectionMemberRow {
  id: string;
  connection_id: string;
  user_id: string;
  role: ConnectionMemberRole;
  is_active: boolean;
  joined_at: string;
  left_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvitationRow {
  id: string;
  connection_id: string;
  inviter_id: string;
  invitee_id: string | null;
  pairing_code: string;
  invite_token: string;
  status: InvitationStatus;
  expires_at: string;
  responded_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DoodleRow {
  id: string;
  connection_id: string | null;
  canvas_session_id: string | null;
  creator_id: string;
  recipient_id: string | null;
  visibility: CanvasVisibility;
  client_operation_id: string;
  caption: string | null;
  vector_payload: Record<string, unknown>;
  delivery_status: DeliveryStatus;
  sent_at: string | null;
  delivered_at: string | null;
  viewed_at: string | null;
  reply_to_doodle_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface MemoryRow {
  id: string;
  connection_id: string;
  created_by: string;
  updated_by: string | null;
  album_id: string | null;
  memory_type: MemoryType;
  doodle_id: string | null;
  media_id: string | null;
  client_operation_id: string;
  title: string | null;
  caption: string | null;
  personal_note: string | null;
  memory_date: string;
  is_important_date: boolean;
  deleted_at: string | null;
  deleted_by: string | null;
  purge_after: string | null;
  created_at: string;
  updated_at: string;
}

export interface WidgetStateRow {
  id: string;
  connection_id: string;
  recipient_id: string;
  latest_doodle_id: string | null;
  latest_delivery_id: string | null;
  sender_id: string | null;
  preview_storage_path: string | null;
  background_theme: string;
  deep_link: string | null;
  delivered_at: string | null;
  revision: number;
  updated_at: string;
}

export interface StreakRow {
  connection_id: string;
  current_streak: number;
  longest_streak: number;
  last_qualified_date: string | null;
  updated_at: string;
}

export interface CanvasSessionRow {
  id: string;
  connection_id: string | null;
  owner_id: string;
  visibility: CanvasVisibility;
  title: string;
  background_style: Record<string, unknown>;
  status: 'draft' | 'archived' | 'sent';
  preview_storage_path: string | null;
  version: number;
  last_edited_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CanvasStrokeRow {
  id: string;
  canvas_session_id: string;
  author_id: string;
  client_operation_id: string;
  sequence_number: number;
  stroke_data: Record<string, unknown>;
  is_undone: boolean;
  created_at: string;
}

export interface DoodleAssetRow {
  id: string;
  doodle_id: string;
  variant: 'full' | 'thumbnail' | 'widget_preview';
  storage_path: string;
  mime_type: string;
  byte_size: number;
  width: number;
  height: number;
  created_at: string;
}

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: Partial<ProfileRow> & Pick<ProfileRow, 'id' | 'display_name'>;
        Update: Partial<ProfileRow>;
      };
      connections: {
        Row: ConnectionRow;
        Insert: Partial<ConnectionRow>;
        Update: Partial<ConnectionRow>;
      };
      connection_members: {
        Row: ConnectionMemberRow;
        Insert: Partial<ConnectionMemberRow> & Pick<ConnectionMemberRow, 'connection_id' | 'user_id' | 'role'>;
        Update: Partial<ConnectionMemberRow>;
      };
      invitations: {
        Row: InvitationRow;
        Insert: Partial<InvitationRow> & Pick<InvitationRow, 'connection_id' | 'inviter_id' | 'pairing_code' | 'expires_at'>;
        Update: Partial<InvitationRow>;
      };
      canvas_sessions: {
        Row: CanvasSessionRow;
        Insert: Partial<CanvasSessionRow> & Pick<CanvasSessionRow, 'owner_id' | 'visibility'>;
        Update: Partial<CanvasSessionRow>;
      };
      canvas_strokes: {
        Row: CanvasStrokeRow;
        Insert: Partial<CanvasStrokeRow> &
          Pick<CanvasStrokeRow, 'canvas_session_id' | 'author_id' | 'client_operation_id' | 'sequence_number' | 'stroke_data'>;
        Update: Partial<CanvasStrokeRow>;
      };
      doodles: {
        Row: DoodleRow;
        Insert: Partial<DoodleRow> & Pick<DoodleRow, 'creator_id' | 'client_operation_id'>;
        Update: Partial<DoodleRow>;
      };
      doodle_assets: {
        Row: DoodleAssetRow;
        Insert: Partial<DoodleAssetRow> &
          Pick<DoodleAssetRow, 'doodle_id' | 'variant' | 'storage_path' | 'mime_type' | 'byte_size' | 'width' | 'height'>;
        Update: Partial<DoodleAssetRow>;
      };
      memories: {
        Row: MemoryRow;
        Insert: Partial<MemoryRow> & Pick<MemoryRow, 'connection_id' | 'created_by' | 'memory_type' | 'client_operation_id'>;
        Update: Partial<MemoryRow>;
      };
      widget_state: {
        Row: WidgetStateRow;
        Insert: Partial<WidgetStateRow> & Pick<WidgetStateRow, 'connection_id' | 'recipient_id'>;
        Update: Partial<WidgetStateRow>;
      };
      streaks: {
        Row: StreakRow;
        Insert: Partial<StreakRow> & Pick<StreakRow, 'connection_id'>;
        Update: Partial<StreakRow>;
      };
      doodle_deliveries: {
        Row: DoodleDeliveryRow;
        Insert: Partial<DoodleDeliveryRow> &
          Pick<
            DoodleDeliveryRow,
            'doodle_id' | 'connection_id' | 'sender_id' | 'recipient_id' | 'client_operation_id'
          >;
        Update: Partial<DoodleDeliveryRow>;
      };
      delivery_attempts: {
        Row: DeliveryAttemptRow;
        Insert: Partial<DeliveryAttemptRow> &
          Pick<DeliveryAttemptRow, 'delivery_id' | 'attempt_number' | 'status'>;
        Update: Partial<DeliveryAttemptRow>;
      };
      notification_dispatch: {
        Row: NotificationDispatchRow;
        Insert: Partial<NotificationDispatchRow> &
          Pick<
            NotificationDispatchRow,
            'notification_id' | 'recipient_id' | 'platform' | 'dedupe_key'
          >;
        Update: Partial<NotificationDispatchRow>;
      };
    };
    Functions: {
      get_my_connection_state: {
        Args: Record<string, never>;
        Returns: ConnectionStateSnapshot;
      };
      create_pairing_invitation: {
        Args: { p_expires_in_hours?: number };
        Returns: { reused: boolean; invitation: InvitationRow };
      };
      preview_pairing_invitation: {
        Args: { p_code_or_token: string };
        Returns: InvitationPreview;
      };
      accept_pairing_invitation: {
        Args: { p_code_or_token: string };
        Returns: { connection: ConnectionRow; partner: PartnerSummary };
      };
      reject_pairing_invitation: {
        Args: { p_code_or_token: string };
        Returns: { status: 'rejected'; invitation_id: string };
      };
      revoke_pairing_invitation: {
        Args: { p_invitation_id: string };
        Returns: { status: 'revoked'; invitation_id: string };
      };
      disconnect_active_connection: {
        Args: Record<string, never>;
        Returns: { disconnected: boolean; connection_id: string; disconnected_at: string };
      };
      update_connection_settings: {
        Args: { p_connection_timezone: string; p_anniversary_date?: string | null };
        Returns: ConnectionRow;
      };
      append_canvas_strokes: {
        Args: {
          p_canvas_session_id: string;
          p_strokes: unknown;
        };
        Returns: {
          canvas_session_id: string;
          version: number;
          inserted_count: number;
          latest_sequence: number;
        };
      };
      set_stroke_undone: {
        Args: {
          p_canvas_session_id: string;
          p_client_operation_id: string;
          p_is_undone: boolean;
        };
        Returns: {
          canvas_session_id: string;
          client_operation_id: string;
          is_undone: boolean;
          version: number;
        };
      };
      save_completed_doodle_from_canvas: {
        Args: {
          p_canvas_session_id: string;
          p_client_operation_id: string;
          p_caption?: string | null;
          p_vector_payload: Record<string, unknown>;
          p_send_to_partner?: boolean;
        };
        Returns: {
          doodle: DoodleRow;
          queued_for_delivery: boolean;
        };
      };
      send_shared_doodle: {
        Args: {
          p_canvas_session_id: string;
          p_client_operation_id: string;
          p_vector_payload: Record<string, unknown>;
          p_caption?: string | null;
          p_reply_to_doodle_id?: string | null;
          p_preview_storage_path?: string | null;
        };
        Returns: {
          idempotent_replay: boolean;
          doodle: DoodleRow;
          delivery: DoodleDeliveryRow;
          notification_id: string | null;
        };
      };
      mark_doodle_viewed: {
        Args: { p_delivery_id: string };
        Returns: { delivery: DoodleDeliveryRow; already_viewed: boolean };
      };
      get_recipient_inbox: {
        Args: { p_limit?: number; p_before?: string | null };
        Returns: { unread_count: number; items: Record<string, unknown>[] };
      };
      register_device_push_token: {
        Args: {
          p_platform: DevicePlatform;
          p_push_token: string;
          p_device_label?: string | null;
        };
        Returns: { id: string };
      };
      deactivate_device_push_token: {
        Args: { p_push_token: string };
        Returns: { deactivated: boolean };
      };
      get_latest_widget_state: {
        Args: Record<string, never>;
        Returns: {
          status: 'disconnected' | 'empty' | 'ready';
          connection_id?: string | null;
          widget: Record<string, unknown> | null;
        };
      };
      get_authorized_doodle_for_deep_link: {
        Args: { p_doodle_id: string };
        Returns: {
          authorized: boolean;
          reason: string;
          item: Record<string, unknown> | null;
        };
      };
    };
  };
}

export interface DoodleDeliveryRow {
  id: string;
  doodle_id: string;
  connection_id: string;
  sender_id: string;
  recipient_id: string;
  client_operation_id: string;
  reply_to_doodle_id: string | null;
  preview_storage_path: string | null;
  status: DeliveryStatus;
  attempt_count: number;
  queued_at: string;
  processing_started_at: string | null;
  delivered_at: string | null;
  viewed_at: string | null;
  failed_at: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface DeliveryAttemptRow {
  id: string;
  delivery_id: string;
  attempt_number: number;
  status: DeliveryStatus;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
}

export interface NotificationDispatchRow {
  id: string;
  notification_id: string;
  delivery_id: string | null;
  recipient_id: string;
  device_token_id: string | null;
  platform: DevicePlatform;
  dedupe_key: string;
  provider_status:
    | 'pending'
    | 'sent'
    | 'suppressed_quiet_hours'
    | 'suppressed_disabled'
    | 'token_invalid'
    | 'failed';
  provider_message_id: string | null;
  error_code: string | null;
  error_message: string | null;
  attempt_count: number;
  dispatched_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PartnerSummary {
  id: string;
  display_name: string;
  avatar_storage_path: string | null;
  bio: string | null;
  timezone: string;
}

export interface PendingInvitationSummary {
  id: string;
  connection_id: string;
  pairing_code: string;
  invite_token: string;
  status: InvitationStatus;
  expires_at: string;
  created_at: string;
}

export interface InvitationPreview {
  invitation_id: string;
  inviter_display_name: string;
  expires_at: string;
  status: InvitationStatus;
}

export interface ConnectionStateSnapshot {
  profile: ProfileRow | null;
  connection: ConnectionRow | null;
  partner: PartnerSummary | null;
  pending_invitation: PendingInvitationSummary | null;
}


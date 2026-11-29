import type {
  ConnectionRow,
  ConnectionStateSnapshot,
  InvitationPreview,
  InvitationRow,
  PartnerSummary,
} from '../types/database';
import { getSupabaseBundle } from './supabase';
import { formatPairingCode, parsePairingInput } from './validation';
import type { ServiceResult } from './authService';

function unconfiguredError<T>(): ServiceResult<T> {
  const { statusMessage } = getSupabaseBundle();
  return {
    ok: false,
    code: 'SUPABASE_NOT_CONFIGURED',
    error: `${statusMessage} Two-person pairing RPCs execute on Supabase PostgreSQL.`,
  };
}

export function buildShareableInviteLinks(invite: {
  invite_token: string;
  pairing_code: string;
}): {
  webLink: string;
  deepLink: string;
  formattedCode: string;
  shareMessage: string;
} {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://dooduo.app';
  const formattedCode = formatPairingCode(invite.pairing_code);
  const webLink = `${origin}/?invite=${encodeURIComponent(invite.invite_token)}`;
  const deepLink = `dooduo://invite/${encodeURIComponent(invite.invite_token)}`;
  const shareMessage = `Join my private Dooduo space using code ${formattedCode} or open: ${webLink}`;
  return { webLink, deepLink, formattedCode, shareMessage };
}

export async function fetchConnectionState(): Promise<ServiceResult<ConnectionStateSnapshot>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('get_my_connection_state');
  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not load connection state.',
    };
  }
  return { ok: true, data: data as ConnectionStateSnapshot };
}

export async function createPairingInvitation(
  expiresInHours = 48
): Promise<ServiceResult<{ reused: boolean; invitation: InvitationRow }>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('create_pairing_invitation', {
    p_expires_in_hours: expiresInHours,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not create pairing invitation.',
    };
  }
  return { ok: true, data: data as { reused: boolean; invitation: InvitationRow } };
}

export async function previewPairingInvitation(
  codeOrLink: string
): Promise<ServiceResult<InvitationPreview>> {
  const parsed = parsePairingInput(codeOrLink);
  if (!parsed.valid || !parsed.normalized) {
    return { ok: false, code: 'VALIDATION_ERROR', error: parsed.error };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('preview_pairing_invitation', {
    p_code_or_token: parsed.normalized,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not verify invitation.',
    };
  }
  return { ok: true, data: data as InvitationPreview };
}

export async function acceptPairingInvitation(
  codeOrLink: string
): Promise<ServiceResult<{ connection: ConnectionRow; partner: PartnerSummary }>> {
  const parsed = parsePairingInput(codeOrLink);
  if (!parsed.valid || !parsed.normalized) {
    return { ok: false, code: 'VALIDATION_ERROR', error: parsed.error };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('accept_pairing_invitation', {
    p_code_or_token: parsed.normalized,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not accept invitation.',
    };
  }
  return { ok: true, data: data as { connection: ConnectionRow; partner: PartnerSummary } };
}

export async function rejectPairingInvitation(
  codeOrLink: string
): Promise<ServiceResult<{ status: 'rejected'; invitation_id: string }>> {
  const parsed = parsePairingInput(codeOrLink);
  if (!parsed.valid || !parsed.normalized) {
    return { ok: false, code: 'VALIDATION_ERROR', error: parsed.error };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('reject_pairing_invitation', {
    p_code_or_token: parsed.normalized,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not reject invitation.',
    };
  }
  return { ok: true, data: data as { status: 'rejected'; invitation_id: string } };
}

export async function revokePairingInvitation(
  invitationId: string
): Promise<ServiceResult<{ status: 'revoked'; invitation_id: string }>> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('revoke_pairing_invitation', {
    p_invitation_id: invitationId,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not cancel invitation.',
    };
  }
  return { ok: true, data: data as { status: 'revoked'; invitation_id: string } };
}

export async function disconnectActiveConnection(): Promise<
  ServiceResult<{ disconnected: boolean; connection_id: string; disconnected_at: string }>
> {
  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('disconnect_active_connection');
  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not disconnect from partner.',
    };
  }
  return {
    ok: true,
    data: data as { disconnected: boolean; connection_id: string; disconnected_at: string },
  };
}

export async function updateConnectionSettings(params: {
  connectionTimezone: string;
  anniversaryDate: string | null;
}): Promise<ServiceResult<ConnectionRow>> {
  if (!params.connectionTimezone.trim()) {
    return { ok: false, code: 'VALIDATION_ERROR', error: 'Select a valid timezone.' };
  }

  const { client } = getSupabaseBundle();
  if (!client) return unconfiguredError();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('update_connection_settings', {
    p_connection_timezone: params.connectionTimezone.trim(),
    p_anniversary_date: params.anniversaryDate,
  });

  if (error || !data) {
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: error?.message ?? 'Could not update connection settings.',
    };
  }
  return { ok: true, data: data as ConnectionRow };
}

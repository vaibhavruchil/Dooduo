// ============================================================================
// Dooduo Phase 4 Supabase Edge Function: send-doodle-push
// Runtime: Deno (Supabase Edge Functions)
// Security:
//   * Verifies caller Supabase JWT via auth.getUser()
//   * Verifies caller === delivery.sender_id (prevents arbitrary push spoofing)
//   * Reads FCM service-account JSON & APNs .p8 private key ONLY from Deno.env
//   * Sends privacy-safe default copy ("You received a little surprise on Dooduo.")
//   * Deduplicates per device via notification_dispatch.dedupe_key
//   * Respects recipient push preferences and quiet hours in recipient timezone
//   * Automatically deactivates expired/invalid FCM & APNs tokens
//   * NEVER exposes private image URLs in push payloads
// ============================================================================

// @ts-nocheck — Deno Edge Runtime module (deployed via `supabase functions deploy send-doodle-push`)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const DEFAULT_PRIVACY_TITLE = 'Dooduo';
const DEFAULT_PRIVACY_BODY = 'You received a little surprise on Dooduo.';

const FCM_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const APNS_PROD_ORIGIN = 'https://api.push.apple.com';
const APNS_SANDBOX_ORIGIN = 'https://api.sandbox.push.apple.com';

interface DispatchRequest {
  delivery_id?: string;
}

interface FcmServiceAccount {
  client_email: string;
  private_key: string;
  project_id: string;
}

function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function isWithinQuietHours(
  now: Date,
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
    const parts = formatter.formatToParts(now);
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const currentMin = hour * 60 + minute;

    const [sh, sm] = quietStart.split(':').map(Number);
    const [eh, em] = quietEnd.split(':').map(Number);
    const startMin = (sh ?? 0) * 60 + (sm ?? 0);
    const endMin = (eh ?? 0) * 60 + (em ?? 0);

    if (startMin === endMin) return false;
    if (startMin < endMin) {
      return currentMin >= startMin && currentMin < endMin;
    }
    // Overnight window (e.g. 22:00 to 07:00)
    return currentMin >= startMin || currentMin < endMin;
  } catch {
    return false;
  }
}

async function getFcmAccessToken(sa: FcmServiceAccount): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: FCM_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(`${header}.${claim}`)
  );

  const assertion = `${header}.${claim}.${base64UrlEncode(new Uint8Array(signature))}`;
  const res = await fetch(FCM_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!res.ok) {
    throw new Error(`FCM OAuth token error (${res.status})`);
  }
  const json = await res.json();
  return json.access_token as string;
}

async function sendFcmPush(params: {
  sa: FcmServiceAccount;
  accessToken: string;
  deviceToken: string;
  title: string;
  body: string;
  deepLink: string;
  deliveryId: string;
  doodleId: string;
  widgetRevision: number;
}): Promise<{ ok: boolean; messageId?: string; invalidToken?: boolean; errorCode?: string; errorMessage?: string }> {
  const projectId = encodeURIComponent(params.sa.project_id);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token: params.deviceToken,
        notification: {
          title: params.title,
          body: params.body,
        },
        data: {
          type: 'new_doodle',
          delivery_id: params.deliveryId,
          doodle_id: params.doodleId,
          deep_link: params.deepLink,
          widget_refresh: 'true',
          widget_revision: String(params.widgetRevision),
        },
        android: {
          priority: 'high',
          notification: {
            channel_id: 'dooduo_doodles',
            visibility: 'PRIVATE',
          },
        },
      },
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (res.ok) {
    return { ok: true, messageId: payload.name };
  }

  const errorCode =
    payload?.error?.details?.[0]?.errorCode ??
    payload?.error?.status ??
    `HTTP_${res.status}`;
  const invalidToken =
    errorCode === 'UNREGISTERED' ||
    errorCode === 'INVALID_ARGUMENT' ||
    res.status === 404;

  return {
    ok: false,
    invalidToken,
    errorCode,
    errorMessage: payload?.error?.message ?? `FCM send failed (${res.status})`,
  };
}

async function createApnsJwt(keyId: string, teamId: string, privateKeyP8: string): Promise<string> {
  const header = base64UrlEncode(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: teamId,
      iat: Math.floor(Date.now() / 1000),
    })
  );

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKeyP8),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(`${header}.${claim}`)
  );

  return `${header}.${claim}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function sendApnsPush(params: {
  jwt: string;
  bundleId: string;
  useSandbox: boolean;
  deviceToken: string;
  title: string;
  body: string;
  deepLink: string;
  deliveryId: string;
  doodleId: string;
  widgetRevision: number;
}): Promise<{ ok: boolean; messageId?: string; invalidToken?: boolean; errorCode?: string; errorMessage?: string }> {
  const origin = params.useSandbox ? APNS_SANDBOX_ORIGIN : APNS_PROD_ORIGIN;
  const endpoint = `${origin}/3/device/${encodeURIComponent(params.deviceToken)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: `bearer ${params.jwt}`,
      'apns-topic': params.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-collapse-id': params.deliveryId,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      aps: {
        alert: {
          title: params.title,
          body: params.body,
        },
        sound: 'default',
        'content-available': 1,
        'mutable-content': 0,
      },
      type: 'new_doodle',
      delivery_id: params.deliveryId,
      doodle_id: params.doodleId,
      deep_link: params.deepLink,
      widget_refresh: true,
      widget_revision: params.widgetRevision,
    }),
  });

  if (res.ok) {
    return { ok: true, messageId: res.headers.get('apns-id') ?? undefined };
  }

  const payload = await res.json().catch(() => ({}));
  const reason = payload?.reason ?? `HTTP_${res.status}`;
  const invalidToken =
    res.status === 410 ||
    reason === 'Unregistered' ||
    reason === 'BadDeviceToken' ||
    reason === 'DeviceTokenNotForTopic';

  return {
    ok: false,
    invalidToken,
    errorCode: reason,
    errorMessage: `APNs rejected push: ${reason}`,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ error: 'Supabase Edge Function environment is not configured.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Missing Authorization bearer token.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // 1) Authenticate caller JWT with user-scoped client
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user) {
    return new Response(JSON.stringify({ error: 'Invalid or expired authentication session.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const body = (await req.json().catch(() => ({}))) as DispatchRequest;
  if (!body.delivery_id || !/^[0-9a-f-]{36}$/i.test(body.delivery_id)) {
    return new Response(JSON.stringify({ error: 'Valid delivery_id UUID is required.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // 2) Load delivery, notification, recipient profile, and active device tokens with service role
  const admin = createClient(supabaseUrl, serviceRoleKey);

  const { data: delivery, error: deliveryErr } = await admin
    .from('doodle_deliveries')
    .select('*')
    .eq('id', body.delivery_id)
    .single();

  if (deliveryErr || !delivery) {
    return new Response(JSON.stringify({ error: 'Delivery record not found.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Strictly enforce caller is the authenticated sender of this delivery
  if (delivery.sender_id !== user.id) {
    return new Response(JSON.stringify({ error: 'Forbidden: caller is not the delivery sender.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { data: notification } = await admin
    .from('notifications')
    .select('*')
    .eq('dedupe_key', `doodle_delivery:${delivery.id}`)
    .single();

  if (!notification) {
    return new Response(JSON.stringify({ error: 'Linked notification record not found.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { data: recipientProfile } = await admin
    .from('profiles')
    .select('id, timezone, push_notifications_enabled, lock_screen_preview_enabled, quiet_hours_start, quiet_hours_end')
    .eq('id', delivery.recipient_id)
    .single();

  const { data: tokens } = await admin
    .from('device_tokens')
    .select('*')
    .eq('user_id', delivery.recipient_id)
    .eq('is_active', true);

  const { data: widgetRow } = await admin
    .from('widget_state')
    .select('revision')
    .eq('connection_id', delivery.connection_id)
    .eq('recipient_id', delivery.recipient_id)
    .maybeSingle();

  const widgetRevision = typeof widgetRow?.revision === 'number' ? widgetRow.revision : 1;
  const activeTokens = tokens ?? [];
  const pushEnabled = recipientProfile?.push_notifications_enabled ?? true;
  const inQuietHours = isWithinQuietHours(
    new Date(),
    recipientProfile?.timezone ?? 'UTC',
    recipientProfile?.quiet_hours_start ?? null,
    recipientProfile?.quiet_hours_end ?? null
  );

  // Privacy-safe copy: default never exposes doodle content or private URLs
  const title = DEFAULT_PRIVACY_TITLE;
  const pushBody = recipientProfile?.lock_screen_preview_enabled
    ? notification.body_private
    : notification.body_redacted || DEFAULT_PRIVACY_BODY;

  const fcmJsonRaw = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON');
  const apnsKeyId = Deno.env.get('APNS_KEY_ID');
  const apnsTeamId = Deno.env.get('APNS_TEAM_ID');
  const apnsBundleId = Deno.env.get('APNS_BUNDLE_ID') ?? 'com.dooduo.app';
  const apnsPrivateKey = Deno.env.get('APNS_PRIVATE_KEY_P8');
  const apnsUseSandbox = Deno.env.get('APNS_USE_SANDBOX') === 'true';

  let fcmServiceAccount: FcmServiceAccount | null = null;
  let fcmAccessToken: string | null = null;
  if (fcmJsonRaw && !fcmJsonRaw.includes('SERVER_ONLY')) {
    try {
      fcmServiceAccount = JSON.parse(fcmJsonRaw) as FcmServiceAccount;
    } catch {
      fcmServiceAccount = null;
    }
  }

  let apnsJwt: string | null = null;

  const summary = {
    delivery_id: delivery.id,
    devices_targeted: activeTokens.length,
    sent: 0,
    skipped_duplicate: 0,
    suppressed: 0,
    invalid_tokens_deactivated: 0,
    failed: 0,
  };

  for (const device of activeTokens) {
    const dedupeKey = `doodle:${delivery.id}:device:${device.id}`;

    // Skip if already successfully sent or intentionally suppressed for this device
    const { data: existingDispatch } = await admin
      .from('notification_dispatch')
      .select('id, provider_status, attempt_count')
      .eq('dedupe_key', dedupeKey)
      .maybeSingle();

    if (
      existingDispatch &&
      (existingDispatch.provider_status === 'sent' ||
        existingDispatch.provider_status === 'suppressed_quiet_hours' ||
        existingDispatch.provider_status === 'suppressed_disabled')
    ) {
      summary.skipped_duplicate += 1;
      continue;
    }

    if (!pushEnabled || inQuietHours) {
      const status = !pushEnabled ? 'suppressed_disabled' : 'suppressed_quiet_hours';
      await admin.from('notification_dispatch').upsert(
        {
          notification_id: notification.id,
          delivery_id: delivery.id,
          recipient_id: delivery.recipient_id,
          device_token_id: device.id,
          platform: device.platform,
          dedupe_key: dedupeKey,
          provider_status: status,
          attempt_count: (existingDispatch?.attempt_count ?? 0) + 1,
        },
        { onConflict: 'dedupe_key' }
      );
      summary.suppressed += 1;
      continue;
    }

    let result: {
      ok: boolean;
      messageId?: string;
      invalidToken?: boolean;
      errorCode?: string;
      errorMessage?: string;
    };

    if (device.platform === 'android') {
      if (!fcmServiceAccount) {
        result = {
          ok: false,
          errorCode: 'FCM_NOT_CONFIGURED',
          errorMessage: 'FCM_SERVICE_ACCOUNT_JSON secret is not configured in Supabase Edge Functions.',
        };
      } else {
        try {
          if (!fcmAccessToken) {
            fcmAccessToken = await getFcmAccessToken(fcmServiceAccount);
          }
          result = await sendFcmPush({
            sa: fcmServiceAccount,
            accessToken: fcmAccessToken,
            deviceToken: device.push_token,
            title,
            body: pushBody,
            deepLink: notification.deep_link,
            deliveryId: delivery.id,
            doodleId: delivery.doodle_id,
            widgetRevision,
          });
        } catch (err) {
          result = {
            ok: false,
            errorCode: 'FCM_REQUEST_ERROR',
            errorMessage: err instanceof Error ? err.message : 'FCM request failed',
          };
        }
      }
    } else {
      // iOS APNs
      if (!apnsKeyId || !apnsTeamId || !apnsPrivateKey || apnsPrivateKey.includes('SERVER_ONLY')) {
        result = {
          ok: false,
          errorCode: 'APNS_NOT_CONFIGURED',
          errorMessage: 'APNs secrets (APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY_P8) are not configured.',
        };
      } else {
        try {
          if (!apnsJwt) {
            apnsJwt = await createApnsJwt(apnsKeyId, apnsTeamId, apnsPrivateKey);
          }
          result = await sendApnsPush({
            jwt: apnsJwt,
            bundleId: apnsBundleId,
            useSandbox: apnsUseSandbox,
            deviceToken: device.push_token,
            title,
            body: pushBody,
            deepLink: notification.deep_link,
            deliveryId: delivery.id,
            doodleId: delivery.doodle_id,
            widgetRevision,
          });
        } catch (err) {
          result = {
            ok: false,
            errorCode: 'APNS_REQUEST_ERROR',
            errorMessage: err instanceof Error ? err.message : 'APNs request failed',
          };
        }
      }
    }

    if (result.invalidToken) {
      await admin
        .from('device_tokens')
        .update({ is_active: false })
        .eq('id', device.id);
      summary.invalid_tokens_deactivated += 1;
    }

    const providerStatus = result.ok
      ? 'sent'
      : result.invalidToken
      ? 'token_invalid'
      : 'failed';

    await admin.from('notification_dispatch').upsert(
      {
        notification_id: notification.id,
        delivery_id: delivery.id,
        recipient_id: delivery.recipient_id,
        device_token_id: device.id,
        platform: device.platform,
        dedupe_key: dedupeKey,
        provider_status: providerStatus,
        provider_message_id: result.messageId ?? null,
        error_code: result.errorCode ?? null,
        error_message: result.errorMessage ?? null,
        attempt_count: (existingDispatch?.attempt_count ?? 0) + 1,
        dispatched_at: result.ok ? new Date().toISOString() : null,
      },
      { onConflict: 'dedupe_key' }
    );

    if (result.ok) {
      summary.sent += 1;
    } else {
      summary.failed += 1;
    }
  }

  // Update notification row audit status (note: doodle_deliveries remains 'delivered' in inbox regardless of OS push outcome)
  await admin
    .from('notifications')
    .update({
      delivery_status: summary.sent > 0 ? 'delivered' : summary.failed > 0 ? 'failed' : 'queued',
      sent_at: summary.sent > 0 ? new Date().toISOString() : notification.sent_at,
      retry_count: notification.retry_count + 1,
      last_error:
        summary.failed > 0
          ? `${summary.failed} device push attempt(s) failed; see notification_dispatch.`
          : null,
    })
    .eq('id', notification.id);

  return new Response(JSON.stringify({ ok: true, summary }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { DevicePlatform } from '../../../src/shared/types/database';
import { mobileSupabase } from './supabase';

export type PushRegistrationStatus =
  | { state: 'registered'; platform: DevicePlatform; token: string }
  | { state: 'denied'; message: string }
  | { state: 'unsupported'; message: string }
  | { state: 'error'; message: string };

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export async function configureAndroidNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('dooduo_doodles', {
    name: 'New Doodles',
    description: 'Private notifications when your partner sends a doodle on Dooduo.',
    importance: Notifications.AndroidImportance.HIGH,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    vibrationPattern: [0, 180, 100, 180],
    lightColor: '#A83C5B',
  });
}

/**
 * Requests OS push permission, obtains the native FCM (Android) or APNs (iOS)
 * device push token, and registers it with Supabase via register_device_push_token.
 * Never places FCM/APNs credentials on the device.
 */
export async function registerNativePushToken(
  deviceLabel?: string
): Promise<PushRegistrationStatus> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return { state: 'unsupported', message: 'Native push tokens are only available on iOS and Android.' };
  }

  if (!mobileSupabase) {
    return {
      state: 'error',
      message: 'Supabase environment variables are missing in mobile/.env.',
    };
  }

  try {
    await configureAndroidNotificationChannel();

    const existingPerms = await Notifications.getPermissionsAsync();
    let finalStatus = existingPerms.status;

    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync({
        ios: {
          allowAlert: true,
          allowBadge: true,
          allowSound: true,
        },
      });
      finalStatus = requested.status;
    }

    if (finalStatus !== 'granted') {
      return {
        state: 'denied',
        message:
          'Notifications are turned off. You can still see every doodle inside Dooduo, or enable notifications in device settings.',
      };
    }

    // Native FCM / APNs token directly compatible with our Supabase Edge Function
    const devicePushToken = await Notifications.getDevicePushTokenAsync();
    const rawToken =
      typeof devicePushToken.data === 'string'
        ? devicePushToken.data
        : JSON.stringify(devicePushToken.data);

    if (!rawToken || rawToken.length < 16) {
      return {
        state: 'error',
        message: 'Device did not return a valid native push token (requires physical device build).',
      };
    }

    const platform: DevicePlatform = Platform.OS === 'ios' ? 'ios' : 'android';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (mobileSupabase.rpc as any)('register_device_push_token', {
      p_platform: platform,
      p_push_token: rawToken,
      p_device_label: deviceLabel ?? `${platform.toUpperCase()} device`,
    });

    if (error) {
      return { state: 'error', message: error.message };
    }

    return { state: 'registered', platform, token: rawToken };
  } catch (err) {
    return {
      state: 'error',
      message:
        err instanceof Error
          ? err.message
          : 'Could not register native push notifications on this device.',
    };
  }
}

export async function unregisterNativePushToken(pushToken: string): Promise<void> {
  if (!mobileSupabase || !pushToken) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (mobileSupabase.rpc as any)('deactivate_device_push_token', {
      p_push_token: pushToken,
    });
  } catch {
    // Non-fatal during sign-out
  }
}

/**
 * Listens for push notification taps and extracts the delivery/doodle ID to
 * open the Dooduo reveal experience directly.
 */
export function subscribeToNotificationTaps(
  onOpenDoodle: (payload: { deliveryId?: string; doodleId?: string }) => void
): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as Record<string, unknown> | undefined;
    const deliveryId = typeof data?.delivery_id === 'string' ? data.delivery_id : undefined;
    const doodleId = typeof data?.doodle_id === 'string' ? data.doodle_id : undefined;
    if (deliveryId || doodleId) {
      onOpenDoodle({ deliveryId, doodleId });
    }
  });
  return () => sub.remove();
}

/**
 * Listens for incoming push notifications carrying `widget_refresh` signals
 * so the main app refreshes the authorized native widget cache promptly.
 */
export function subscribeToWidgetRefreshPushSignals(
  onRefreshSignal: (meta: { doodleId?: string; revision?: number }) => void
): () => void {
  const sub = Notifications.addNotificationReceivedListener((notification) => {
    const data = notification.request.content.data as Record<string, unknown> | undefined;
    if (data?.widget_refresh === true || data?.widget_refresh === 'true') {
      const doodleId = typeof data.doodle_id === 'string' ? data.doodle_id : undefined;
      const revRaw = data.widget_revision;
      const revision =
        typeof revRaw === 'number'
          ? revRaw
          : typeof revRaw === 'string'
          ? Number.parseInt(revRaw, 10)
          : undefined;
      onRefreshSignal({
        doodleId,
        revision: Number.isFinite(revision) ? revision : undefined,
      });
    }
  });
  return () => sub.remove();
}

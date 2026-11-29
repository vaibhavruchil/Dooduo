import { NativeModules, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import type {
  BackendWidgetStateResponse,
  WidgetSnapshotV1,
} from '../../../src/shared/widgets/types';
import {
  buildWidgetCacheFileName,
  buildWidgetSnapshotFromBackend,
  createClearedWidgetSnapshot,
  createErrorWidgetSnapshot,
  isSignedUrlExpired,
  shouldApplyWidgetUpdate,
} from '../../../src/shared/widgets/widgetEngine';
import { mobileSupabase } from './supabase';

interface DooduoWidgetNativeBridge {
  setWidgetSnapshot(
    snapshotJson: string,
    localImagePath: string | null,
    targetFileName: string | null
  ): Promise<boolean>;
  clearWidgetCache(reason: 'signed_out' | 'disconnected'): Promise<boolean>;
  reloadWidgets(): Promise<boolean>;
  getInstalledWidgetCount(): Promise<number>;
}

const nativeBridge = NativeModules.DooduoWidgetBridge as DooduoWidgetNativeBridge | undefined;

const LOCAL_CACHE_DIR = `${FileSystem.cacheDirectory ?? ''}dooduo-widget/`;
const SIGNED_URL_TTL_SECONDS = 300; // 5-minute short-lived signed URLs for private Storage

let lastAppliedSnapshot: WidgetSnapshotV1 | null = null;
let cachedSignedUrlMeta: {
  storagePath: string;
  signedUrl: string;
  expiresAtIso: string;
} | null = null;

async function ensureLocalCacheDir(): Promise<void> {
  if (!FileSystem.cacheDirectory) return;
  const info = await FileSystem.getInfoAsync(LOCAL_CACHE_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(LOCAL_CACHE_DIR, { intermediates: true });
  }
}

/**
 * Retrieves an authorized short-lived signed URL for a private doodle asset,
 * automatically refreshing whenever the previously issued signed URL is expired
 * or near expiry. Never persists raw signed URLs into widget snapshots.
 */
async function getFreshAuthorizedPreviewUrl(storagePath: string): Promise<string | null> {
  if (!mobileSupabase) return null;

  if (
    cachedSignedUrlMeta &&
    cachedSignedUrlMeta.storagePath === storagePath &&
    !isSignedUrlExpired(cachedSignedUrlMeta.expiresAtIso)
  ) {
    return cachedSignedUrlMeta.signedUrl;
  }

  const { data, error } = await mobileSupabase.storage
    .from('doodles')
    .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);

  if (error || !data?.signedUrl) {
    cachedSignedUrlMeta = null;
    return null;
  }

  const expiresAtIso = new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000).toISOString();
  cachedSignedUrlMeta = {
    storagePath,
    signedUrl: data.signedUrl,
    expiresAtIso,
  };
  return data.signedUrl;
}

/**
 * Downloads the latest authorized doodle preview into local app cache with
 * one automatic retry using a freshly minted signed URL if the first download
 * encounters an expired-token HTTP 400/401/403 response.
 */
async function downloadPreviewToLocalCache(
  storagePath: string,
  targetFileName: string
): Promise<string | null> {
  try {
    await ensureLocalCacheDir();
    const localUri = `${LOCAL_CACHE_DIR}${targetFileName}`;

    const attemptDownload = async (forceFreshUrl: boolean): Promise<boolean> => {
      if (forceFreshUrl) {
        cachedSignedUrlMeta = null;
      }
      const signedUrl = await getFreshAuthorizedPreviewUrl(storagePath);
      if (!signedUrl) return false;
      const result = await FileSystem.downloadAsync(signedUrl, localUri);
      return result.status >= 200 && result.status < 300;
    };

    let ok = await attemptDownload(false);
    if (!ok) {
      // Recover cleanly from expired signed URLs
      ok = await attemptDownload(true);
    }

    return ok ? localUri : null;
  } catch {
    return null;
  }
}

/**
 * Fetches `get_latest_widget_state()` for the authenticated user, enforces
 * monotonic out-of-order protection, caches the authorized preview locally,
 * writes the WidgetSnapshotV1 to Android SharedPreferences / iOS App Group
 * (`group.com.dooduo.shared`), and requests OS widget reload.
 */
export async function syncLatestWidgetFromBackend(
  authenticatedUserId: string
): Promise<{ ok: boolean; snapshot: WidgetSnapshotV1 | null; skippedReason?: string }> {
  if (!mobileSupabase) {
    return { ok: false, snapshot: null, skippedReason: 'supabase_unconfigured' };
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (mobileSupabase.rpc as any)('get_latest_widget_state');
    if (error || !data) {
      const errSnap = createErrorWidgetSnapshot(
        'Open Dooduo to refresh your latest doodle.',
        lastAppliedSnapshot
      );
      return { ok: false, snapshot: errSnap, skippedReason: error?.message ?? 'rpc_failed' };
    }

    const response = data as BackendWidgetStateResponse;

    if (response.status === 'disconnected') {
      await clearNativeWidgets('disconnected');
      return { ok: true, snapshot: lastAppliedSnapshot };
    }

    let localImagePath: string | null = null;
    let targetFileName: string | null = null;

    if (response.status === 'ready' && response.widget?.preview_storage_path) {
      targetFileName = buildWidgetCacheFileName(
        response.widget.latest_doodle_id,
        response.widget.revision
      );
      localImagePath = await downloadPreviewToLocalCache(
        response.widget.preview_storage_path,
        targetFileName
      );
      if (!localImagePath) {
        targetFileName = null;
      }
    }

    const candidate = buildWidgetSnapshotFromBackend({
      authenticatedUserId,
      response,
      cachedImageFileName: targetFileName,
      previousRevision: lastAppliedSnapshot?.revision ?? 0,
    });

    const decision = shouldApplyWidgetUpdate(lastAppliedSnapshot, candidate);
    if (!decision.apply) {
      return {
        ok: true,
        snapshot: lastAppliedSnapshot,
        skippedReason: decision.reason,
      };
    }

    lastAppliedSnapshot = candidate;

    if (nativeBridge && (Platform.OS === 'ios' || Platform.OS === 'android')) {
      await nativeBridge.setWidgetSnapshot(
        JSON.stringify(candidate),
        localImagePath,
        targetFileName
      );
    }

    return { ok: true, snapshot: candidate };
  } catch (err) {
    return {
      ok: false,
      snapshot: lastAppliedSnapshot,
      skippedReason: err instanceof Error ? err.message : 'sync_error',
    };
  }
}

/**
 * Immediately clears cached widget images and resets Android & iOS widgets
 * to `signed_out` or `disconnected` when auth session ends or pair disconnects.
 */
export async function clearNativeWidgets(
  reason: 'signed_out' | 'disconnected'
): Promise<void> {
  cachedSignedUrlMeta = null;
  lastAppliedSnapshot = createClearedWidgetSnapshot(reason, lastAppliedSnapshot?.revision ?? 0);

  try {
    if (FileSystem.cacheDirectory) {
      const info = await FileSystem.getInfoAsync(LOCAL_CACHE_DIR);
      if (info.exists) {
        await FileSystem.deleteAsync(LOCAL_CACHE_DIR, { idempotent: true });
      }
    }
  } catch {
    // Non-fatal local cache cleanup
  }

  if (nativeBridge && (Platform.OS === 'ios' || Platform.OS === 'android')) {
    try {
      await nativeBridge.clearWidgetCache(reason);
    } catch {
      // Native bridge unavailable (e.g. Expo Go)
    }
  }
}

export async function requestNativeWidgetReload(): Promise<void> {
  if (nativeBridge && (Platform.OS === 'ios' || Platform.OS === 'android')) {
    try {
      await nativeBridge.reloadWidgets();
    } catch {
      // Native bridge unavailable
    }
  }
}

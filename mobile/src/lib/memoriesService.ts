import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import {
  COMPRESSED_PHOTO_MAX_DIMENSION,
  THUMBNAIL_MAX_DIMENSION,
  type ImportantDateCategory,
  type ImportantDateItem,
  type MediaAssetItem,
  type PhotoUploadTask,
  type SharedAlbumItem,
  type SharedMemoryItem,
  type TrashRecordItem,
} from '../../../src/shared/memories/types';
import {
  buildMediaStoragePath,
  computeResizeDimensions,
  SignedUrlCache,
  validateAlbumInput,
  validateImageCandidate,
  validateImportantDateInput,
  validateMemoryInput,
} from '../../../src/shared/memories/memoriesEngine';
import {
  cacheMemoryTimeline,
  clearLocalMemoriesStore,
  listPendingPhotoUploads,
  loadCachedMemoryTimeline,
  removePendingPhotoUpload,
  upsertPendingPhotoUpload,
} from '../storage/memorySqliteStore';
import { mobileSupabase } from './supabase';

const SIGNED_URL_TTL_SECONDS = 300; // 5 minutes — strictly private signed URLs
const signedUrlCache = new SignedUrlCache();

export async function clearMemoriesLocalCaches(): Promise<void> {
  signedUrlCache.clear();
  await clearLocalMemoriesStore();
}

function requireSupabase() {
  if (!mobileSupabase) {
    throw new Error(
      'Supabase environment variables (EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY) are not configured in mobile/.env.'
    );
  }
  return mobileSupabase;
}

/**
 * Resolves a short-lived signed URL for a private 'media' Storage path.
 * Never returns public URLs; caches in memory with expiry skew eviction.
 */
export async function resolvePrivateMediaUrl(storagePath: string | null): Promise<string | null> {
  if (!storagePath) return null;
  const cached = signedUrlCache.get(storagePath);
  if (cached) return cached;

  const client = requireSupabase();
  const { data, error } = await client.storage
    .from('media')
    .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);

  if (error || !data?.signedUrl) {
    return null;
  }

  signedUrlCache.set(storagePath, data.signedUrl, SIGNED_URL_TTL_SECONDS);
  return data.signedUrl;
}

/**
 * Picks a photo from the device library or camera with clear permission checks.
 */
export async function pickPhotoAsset(
  source: 'library' | 'camera'
): Promise<ImagePicker.ImagePickerAsset | null> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      throw new Error('Camera permission is required to capture a photo for your shared space.');
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 1,
      exif: false,
    });
    return result.canceled ? null : result.assets[0] ?? null;
  }

  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    throw new Error('Photo library permission is required to select a photo.');
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1,
    exif: false,
    allowsMultipleSelection: false,
  });
  return result.canceled ? null : result.assets[0] ?? null;
}

async function readLocalFileAsArrayBuffer(uri: string): Promise<{
  buffer: ArrayBuffer;
  byteSize: number;
}> {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || info.isDirectory) {
    throw new Error('Selected image file is no longer accessible on device.');
  }
  const response = await fetch(uri);
  const buffer = await response.arrayBuffer();
  return { buffer, byteSize: buffer.byteLength };
}

/**
 * Compresses full photo (max 1600px) and generates fast-loading thumbnail (max 480px)
 * while stripping unnecessary metadata via expo-image-manipulator.
 */
export async function preparePhotoUploadTask(params: {
  asset: ImagePicker.ImagePickerAsset;
  caption?: string | null;
  albumId?: string | null;
  memoryId?: string | null;
}): Promise<PhotoUploadTask> {
  const { asset } = params;
  const mimeType = (asset.mimeType ?? 'image/jpeg').toLowerCase() as PhotoUploadTask['mimeType'];
  const rawSize = asset.fileSize ?? 1;
  const candidateCheck = validateImageCandidate({ mimeType, byteSize: rawSize });
  if (!candidateCheck.valid) {
    throw new Error(candidateCheck.reason ?? 'Unsupported photo.');
  }

  const clientOperationId = Crypto.randomUUID();
  const fullTarget = computeResizeDimensions(
    asset.width || COMPRESSED_PHOTO_MAX_DIMENSION,
    asset.height || COMPRESSED_PHOTO_MAX_DIMENSION,
    COMPRESSED_PHOTO_MAX_DIMENSION
  );
  const thumbTarget = computeResizeDimensions(
    fullTarget.width,
    fullTarget.height,
    THUMBNAIL_MAX_DIMENSION
  );

  const compressed = await ImageManipulator.manipulateAsync(
    asset.uri,
    fullTarget.resized ? [{ resize: { width: fullTarget.width, height: fullTarget.height } }] : [],
    { compress: 0.82, format: ImageManipulator.SaveFormat.JPEG }
  );

  const thumbnail = await ImageManipulator.manipulateAsync(
    compressed.uri,
    thumbTarget.resized
      ? [{ resize: { width: thumbTarget.width, height: thumbTarget.height } }]
      : [],
    { compress: 0.72, format: ImageManipulator.SaveFormat.JPEG }
  );

  const compressedInfo = await FileSystem.getInfoAsync(compressed.uri);
  const compressedBytes =
    compressedInfo.exists && !compressedInfo.isDirectory ? compressedInfo.size ?? rawSize : rawSize;

  const task: PhotoUploadTask = {
    clientOperationId,
    localUri: asset.uri,
    compressedUri: compressed.uri,
    thumbnailUri: thumbnail.uri,
    mimeType: 'image/jpeg',
    byteSize: compressedBytes,
    width: compressed.width,
    height: compressed.height,
    caption: params.caption?.trim() || null,
    albumId: params.albumId ?? null,
    memoryId: params.memoryId ?? null,
    status: 'compressing',
    progress: 25,
    attempts: 0,
    errorMessage: null,
    uploadedMedia: null,
  };

  await upsertPendingPhotoUpload(task);
  return task;
}

/**
 * Uploads compressed image + thumbnail to private 'media' bucket and registers
 * the row via idempotent `register_uploaded_media`. Preserves `clientOperationId`
 * in SQLite on failure so retrying never duplicates records or files.
 */
export async function executePhotoUploadTask(params: {
  task: PhotoUploadTask;
  connectionId: string;
  uploaderId: string;
  onProgress?: (updated: PhotoUploadTask) => void;
}): Promise<PhotoUploadTask> {
  const client = requireSupabase();
  let current: PhotoUploadTask = {
    ...params.task,
    status: 'uploading',
    progress: 45,
    attempts: params.task.attempts + 1,
    errorMessage: null,
  };
  await upsertPendingPhotoUpload(current);
  params.onProgress?.(current);

  try {
    const fullUri = current.compressedUri ?? current.localUri;
    const fullPath = buildMediaStoragePath({
      connectionId: params.connectionId,
      uploaderId: params.uploaderId,
      clientOperationId: current.clientOperationId,
      variant: 'full',
      extension: 'jpg',
    });

    const fullData = await readLocalFileAsArrayBuffer(fullUri);
    const { error: uploadErr } = await client.storage
      .from('media')
      .upload(fullPath, fullData.buffer, {
        contentType: 'image/jpeg',
        upsert: true, // Safe idempotent retry for the exact same clientOperationId path
      });

    if (uploadErr) {
      throw new Error(`Private photo upload failed: ${uploadErr.message}`);
    }

    current = { ...current, progress: 70 };
    params.onProgress?.(current);

    let thumbPath: string | null = null;
    if (current.thumbnailUri) {
      thumbPath = buildMediaStoragePath({
        connectionId: params.connectionId,
        uploaderId: params.uploaderId,
        clientOperationId: current.clientOperationId,
        variant: 'thumb',
        extension: 'jpg',
      });
      const thumbData = await readLocalFileAsArrayBuffer(current.thumbnailUri);
      const { error: thumbErr } = await client.storage
        .from('media')
        .upload(thumbPath, thumbData.buffer, {
          contentType: 'image/jpeg',
          upsert: true,
        });
      if (thumbErr) {
        // Non-fatal: full photo uploaded; proceed without thumbnail path
        thumbPath = null;
      }
    }

    current = { ...current, status: 'registering', progress: 88 };
    await upsertPendingPhotoUpload(current);
    params.onProgress?.(current);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: rpcErr } = await (client.rpc as any)('register_uploaded_media', {
      p_client_operation_id: current.clientOperationId,
      p_storage_path: fullPath,
      p_mime_type: 'image/jpeg',
      p_byte_size: fullData.byteSize,
      p_thumbnail_path: thumbPath,
      p_width: current.width,
      p_height: current.height,
      p_caption: current.caption,
      p_album_id: current.albumId,
      p_memory_id: current.memoryId,
    });

    if (rpcErr || !data?.media) {
      throw new Error(rpcErr?.message ?? 'Could not register uploaded photo on server.');
    }

    const row = data.media;
    const uploadedMedia: MediaAssetItem = {
      id: row.id,
      connectionId: row.connection_id,
      uploaderId: row.uploader_id,
      clientOperationId: row.client_operation_id,
      storagePath: row.storage_path,
      thumbnailPath: row.thumbnail_path ?? null,
      mimeType: row.mime_type,
      byteSize: row.byte_size,
      width: row.width ?? null,
      height: row.height ?? null,
      caption: row.caption ?? null,
      createdAt: row.created_at,
    };

    const done: PhotoUploadTask = {
      ...current,
      status: 'uploaded',
      progress: 100,
      errorMessage: null,
      uploadedMedia,
    };

    await removePendingPhotoUpload(done.clientOperationId);
    params.onProgress?.(done);
    return done;
  } catch (err) {
    const failed: PhotoUploadTask = {
      ...current,
      status: 'failed',
      errorMessage: err instanceof Error ? err.message : 'Upload interrupted. Tap retry.',
    };
    await upsertPendingPhotoUpload(failed);
    params.onProgress?.(failed);
    return failed;
  }
}

export async function getPendingUploads(): Promise<PhotoUploadTask[]> {
  return listPendingPhotoUploads();
}

export async function fetchMemoryTimeline(params: {
  connectionId: string;
  limit?: number;
  beforeDate?: string | null;
  beforeCreatedAt?: string | null;
  albumId?: string | null;
}): Promise<{ items: SharedMemoryItem[]; totalCount: number; fromCache: boolean }> {
  try {
    const client = requireSupabase();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (client.rpc as any)('get_memory_timeline', {
      p_limit: params.limit ?? 20,
      p_before_date: params.beforeDate ?? null,
      p_before_created_at: params.beforeCreatedAt ?? null,
      p_album_id: params.albumId ?? null,
    });

    if (error) throw new Error(error.message);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawItems: any[] = data?.items ?? [];
    const items: SharedMemoryItem[] = rawItems.map((row) => ({
      id: row.id,
      connectionId: row.connection_id,
      createdBy: row.created_by,
      creatorName: row.creator_name ?? 'Partner',
      albumId: row.album_id ?? null,
      memoryType: row.memory_type,
      doodleId: row.doodle_id ?? null,
      title: row.title,
      caption: row.caption ?? null,
      personalNote: row.personal_note ?? null,
      memoryDate: row.memory_date,
      isImportantDate: Boolean(row.is_important_date),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      media: (row.media ?? []).map((med: any) => ({
        id: med.id,
        connectionId: row.connection_id,
        uploaderId: med.uploader_id,
        clientOperationId: med.id,
        storagePath: med.storage_path,
        thumbnailPath: med.thumbnail_path ?? null,
        mimeType: med.mime_type,
        byteSize: med.byte_size,
        width: med.width ?? null,
        height: med.height ?? null,
        caption: med.caption ?? null,
        createdAt: med.created_at,
      })),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      reactions: (row.reactions ?? []).map((r: any) => ({
        id: r.id,
        userId: r.user_id,
        symbol: r.symbol,
        createdAt: r.created_at,
      })),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    if (!params.beforeDate && !params.albumId) {
      await cacheMemoryTimeline(params.connectionId, items);
    }

    return { items, totalCount: Number(data?.total_count ?? items.length), fromCache: false };
  } catch (err) {
    const cached = await loadCachedMemoryTimeline(params.connectionId);
    if (cached.length > 0) {
      return { items: cached, totalCount: cached.length, fromCache: true };
    }
    throw err;
  }
}

export async function createSharedMemory(input: {
  title: string;
  caption?: string | null;
  personalNote?: string | null;
  memoryDate: string;
  memoryType?: 'photo' | 'doodle' | 'note' | 'milestone';
  mediaIds?: string[];
  doodleId?: string | null;
  albumId?: string | null;
  isImportantDate?: boolean;
  importantCategory?: ImportantDateCategory;
}): Promise<void> {
  const check = validateMemoryInput(input);
  if (!check.valid) throw new Error(check.errors[0]);

  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.rpc as any)('create_shared_memory', {
    p_client_operation_id: Crypto.randomUUID(),
    p_title: input.title.trim(),
    p_caption: input.caption?.trim() || null,
    p_personal_note: input.personalNote?.trim() || null,
    p_memory_date: input.memoryDate,
    p_memory_type: input.memoryType ?? (input.mediaIds?.length ? 'photo' : 'note'),
    p_media_ids: input.mediaIds ?? [],
    p_doodle_id: input.doodleId ?? null,
    p_album_id: input.albumId ?? null,
    p_is_important_date: Boolean(input.isImportantDate),
    p_important_category: input.importantCategory ?? 'special_moment',
  });
  if (error) throw new Error(error.message);
}

export async function toggleMemoryReaction(memoryId: string, symbol: string): Promise<void> {
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.rpc as any)('toggle_memory_reaction', {
    p_memory_id: memoryId,
    p_symbol: symbol,
  });
  if (error) throw new Error(error.message);
}

export async function fetchSharedAlbums(connectionId: string): Promise<SharedAlbumItem[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('albums')
    .select('id, connection_id, created_by, title, description, cover_media_id, created_at, updated_at')
    .eq('connection_id', connectionId)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: itemCounts } = await (client as any)
    .from('album_items')
    .select('album_id')
    .eq('connection_id', connectionId);

  const countMap = new Map<string, number>();
  for (const row of itemCounts ?? []) {
    countMap.set(row.album_id, (countMap.get(row.album_id) ?? 0) + 1);
  }

  return (data ?? []).map((row) => ({
    id: row.id,
    connectionId: row.connection_id,
    createdBy: row.created_by,
    title: row.title,
    description: row.description ?? null,
    coverMediaId: row.cover_media_id ?? null,
    coverThumbnailPath: null,
    itemCount: countMap.get(row.id) ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export async function createSharedAlbum(title: string, description?: string | null): Promise<void> {
  const check = validateAlbumInput({ title, description });
  if (!check.valid) throw new Error(check.errors[0]);
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.rpc as any)('create_shared_album', {
    p_title: title.trim(),
    p_description: description?.trim() || null,
  });
  if (error) throw new Error(error.message);
}

export async function renameSharedAlbum(albumId: string, title: string): Promise<void> {
  const check = validateAlbumInput({ title });
  if (!check.valid) throw new Error(check.errors[0]);
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.rpc as any)('update_shared_album', {
    p_album_id: albumId,
    p_title: title.trim(),
  });
  if (error) throw new Error(error.message);
}

export async function deleteSharedAlbumSafely(albumId: string): Promise<void> {
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.rpc as any)('delete_shared_album', {
    p_album_id: albumId,
  });
  if (error) throw new Error(error.message);
}

export async function fetchImportantDates(connectionId: string): Promise<ImportantDateItem[]> {
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client as any)
    .from('important_dates')
    .select('id, connection_id, created_by, memory_id, title, description, event_date, category, is_recurring_yearly, created_at')
    .eq('connection_id', connectionId)
    .order('event_date', { ascending: false });

  if (error) throw new Error(error.message);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((row: any) => ({
    id: row.id,
    connectionId: row.connection_id,
    createdBy: row.created_by,
    memoryId: row.memory_id ?? null,
    title: row.title,
    description: row.description ?? null,
    eventDate: row.event_date,
    category: row.category,
    isRecurringYearly: Boolean(row.is_recurring_yearly),
    createdAt: row.created_at,
  }));
}

export async function createImportantDate(input: {
  title: string;
  eventDate: string;
  category: ImportantDateCategory;
  description?: string | null;
  isRecurringYearly?: boolean;
}): Promise<void> {
  const check = validateImportantDateInput(input);
  if (!check.valid) throw new Error(check.errors[0]);
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.rpc as any)('create_important_date', {
    p_title: input.title.trim(),
    p_event_date: input.eventDate,
    p_category: input.category,
    p_description: input.description?.trim() || null,
    p_is_recurring_yearly: input.isRecurringYearly ?? true,
  });
  if (error) throw new Error(error.message);
}

export async function softDeleteMemory(memoryId: string): Promise<void> {
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.rpc as any)('soft_delete_memory', {
    p_memory_id: memoryId,
  });
  if (error) throw new Error(error.message);
}

export async function restoreMemoryFromTrash(memoryId: string): Promise<void> {
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.rpc as any)('restore_memory_from_trash', {
    p_memory_id: memoryId,
  });
  if (error) throw new Error(error.message);
}

export async function restoreMediaFromTrash(mediaId: string): Promise<void> {
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.rpc as any)('restore_media_from_trash', {
    p_media_id: mediaId,
  });
  if (error) throw new Error(error.message);
}

export async function fetchTrashItems(): Promise<{
  serverNow: string;
  items: TrashRecordItem[];
}> {
  const client = requireSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.rpc as any)('get_trash_items', {
    p_limit: 50,
  });
  if (error) throw new Error(error.message);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRow = (row: any): TrashRecordItem => ({
    itemKind: row.item_kind,
    id: row.id,
    title: row.title,
    caption: row.caption ?? null,
    memoryDate: row.memory_date ?? null,
    storagePath: row.storage_path ?? null,
    thumbnailPath: row.thumbnail_path ?? null,
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
    deletedByName: row.deleted_by_name ?? 'Partner',
    purgeAfter: row.purge_after,
    remainingSeconds: Number(row.remaining_seconds ?? 0),
    isExpired: Boolean(row.is_expired),
  });

  const combined = [...(data?.memories ?? []), ...(data?.media ?? [])].map(mapRow);
  return {
    serverNow: data?.server_now ?? new Date().toISOString(),
    items: combined,
  };
}

export function subscribeToMemoriesRealtime(
  connectionId: string,
  onChange: () => void
): () => void {
  if (!mobileSupabase) return () => {};
  const channel = mobileSupabase
    .channel(`memories:${connectionId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'memories', filter: `connection_id=eq.${connectionId}` },
      onChange
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'albums', filter: `connection_id=eq.${connectionId}` },
      onChange
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'important_dates', filter: `connection_id=eq.${connectionId}` },
      onChange
    )
    .subscribe();

  return () => {
    void mobileSupabase?.removeChannel(channel);
  };
}

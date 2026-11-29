export type PhotoUploadStatus =
  | 'idle'
  | 'picking'
  | 'compressing'
  | 'uploading'
  | 'registering'
  | 'uploaded'
  | 'failed';

export type ImportantDateCategory =
  | 'first_meeting'
  | 'birthday'
  | 'anniversary'
  | 'first_trip'
  | 'special_moment';

export interface MediaAssetItem {
  id: string;
  connectionId: string;
  uploaderId: string;
  clientOperationId: string;
  storagePath: string;
  thumbnailPath: string | null;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic';
  byteSize: number;
  width: number | null;
  height: number | null;
  caption: string | null;
  createdAt: string;
}

export interface MemoryReactionItem {
  id: string;
  userId: string;
  symbol: string;
  createdAt: string;
}

export interface SharedMemoryItem {
  id: string;
  connectionId: string;
  createdBy: string;
  creatorName: string;
  albumId: string | null;
  memoryType: 'doodle' | 'photo' | 'note' | 'milestone';
  doodleId: string | null;
  title: string;
  caption: string | null;
  personalNote: string | null;
  /** Strict date-only YYYY-MM-DD (timezone-safe) */
  memoryDate: string;
  isImportantDate: boolean;
  media: MediaAssetItem[];
  reactions: MemoryReactionItem[];
  createdAt: string;
  updatedAt: string;
}

export interface MemoryTimelineGroup {
  groupKey: string; // YYYY-MM
  label: string; // e.g. "November 2026"
  memories: SharedMemoryItem[];
}

export interface SharedAlbumItem {
  id: string;
  connectionId: string;
  createdBy: string;
  title: string;
  description: string | null;
  coverMediaId: string | null;
  coverThumbnailPath: string | null;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ImportantDateItem {
  id: string;
  connectionId: string;
  createdBy: string;
  memoryId: string | null;
  title: string;
  description: string | null;
  /** Strict date-only YYYY-MM-DD */
  eventDate: string;
  category: ImportantDateCategory;
  isRecurringYearly: boolean;
  createdAt: string;
}

export interface TrashRecordItem {
  itemKind: 'memory' | 'media';
  id: string;
  title: string;
  caption?: string | null;
  memoryDate?: string | null;
  storagePath?: string | null;
  thumbnailPath?: string | null;
  deletedAt: string;
  deletedBy: string;
  deletedByName: string;
  purgeAfter: string;
  remainingSeconds: number;
  isExpired: boolean;
}

export interface PhotoUploadTask {
  clientOperationId: string;
  localUri: string;
  compressedUri: string | null;
  thumbnailUri: string | null;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic';
  byteSize: number;
  width: number;
  height: number;
  caption: string | null;
  albumId: string | null;
  memoryId: string | null;
  status: PhotoUploadStatus;
  progress: number; // 0..100
  attempts: number;
  errorMessage: string | null;
  uploadedMedia: MediaAssetItem | null;
}

export const MEMORY_REACTION_SYMBOLS = ['❤️', '🥹', '✨', '😂', '🫂'] as const;

export const IMPORTANT_DATE_CATEGORIES: ReadonlyArray<{
  id: ImportantDateCategory;
  label: string;
}> = [
  { id: 'first_meeting', label: 'First meeting' },
  { id: 'birthday', label: 'Birthday' },
  { id: 'anniversary', label: 'Anniversary' },
  { id: 'first_trip', label: 'First trip' },
  { id: 'special_moment', label: 'Special moment' },
];

export const ALLOWED_PHOTO_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
]);

export const MAX_PHOTO_BYTE_SIZE = 50 * 1024 * 1024; // 50 MB hard cap
export const COMPRESSED_PHOTO_MAX_DIMENSION = 1600;
export const THUMBNAIL_MAX_DIMENSION = 480;
export const TRASH_RETENTION_DAYS = 30;

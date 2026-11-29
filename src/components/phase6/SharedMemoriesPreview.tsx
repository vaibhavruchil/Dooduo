import React, { useMemo, useState } from 'react';
import {
  CalendarHeart,
  FolderHeart,
  ImagePlus,
  Images,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { getSupabaseBundle } from '../../shared/lib/supabase';
import {
  IMPORTANT_DATE_CATEGORIES,
  MEMORY_REACTION_SYMBOLS,
  TRASH_RETENTION_DAYS,
  type ImportantDateCategory,
  type ImportantDateItem,
  type PhotoUploadTask,
  type SharedAlbumItem,
  type SharedMemoryItem,
  type TrashRecordItem,
} from '../../shared/memories/types';
import {
  computeTrashRetentionStatus,
  formatDateOnlyHuman,
  groupMemoriesByMonthYear,
  validateAlbumInput,
  validateImportantDateInput,
  validateMemoryInput,
} from '../../shared/memories/memoriesEngine';
import { DooduoBlob, DooduoLandscapeThumb } from '../DoodleMotifs';

type MemoriesSection = 'timeline' | 'albums' | 'dates' | 'trash';

interface LocalPreviewSnapshot {
  loaded: boolean;
  memories: SharedMemoryItem[];
  albums: (SharedAlbumItem & { linkedMemoryIds: string[] })[];
  dates: ImportantDateItem[];
  trash: TrashRecordItem[];
  trashedMemoryBackups: Record<string, SharedMemoryItem>;
  uploadTask: PhotoUploadTask | null;
}

const PREVIEW_SERVER_NOW = '2026-11-29T12:00:00.000Z';

function createInitialSampleSnapshot(): LocalPreviewSnapshot {
  const m1: SharedMemoryItem = {
    id: 'preview-mem-1',
    connectionId: 'preview-conn',
    createdBy: 'preview-partner',
    creatorName: 'Maya',
    albumId: 'preview-alb-1',
    memoryType: 'photo',
    doodleId: null,
    title: 'Rainy window lattes',
    caption: 'Shared a cardamom bun and drew little clouds on the napkin.',
    personalNote: 'Still my favorite Sunday afternoon this year.',
    memoryDate: '2026-11-24',
    isImportantDate: false,
    media: [
      {
        id: 'preview-media-1',
        connectionId: 'preview-conn',
        uploaderId: 'preview-partner',
        clientOperationId: 'op-sample-1',
        storagePath: 'preview-conn/preview-partner/op-sample-1.jpg',
        thumbnailPath: 'preview-conn/preview-partner/op-sample-1_thumb.jpg',
        mimeType: 'image/jpeg',
        byteSize: 318_000,
        width: 1600,
        height: 1200,
        caption: 'Warm cafe table',
        createdAt: '2026-11-24T15:30:00.000Z',
      },
      {
        id: 'preview-media-2',
        connectionId: 'preview-conn',
        uploaderId: 'preview-self',
        clientOperationId: 'op-sample-2',
        storagePath: 'preview-conn/preview-self/op-sample-2.jpg',
        thumbnailPath: 'preview-conn/preview-self/op-sample-2_thumb.jpg',
        mimeType: 'image/jpeg',
        byteSize: 284_000,
        width: 1200,
        height: 1600,
        caption: 'Raindrops on glass',
        createdAt: '2026-11-24T15:35:00.000Z',
      },
    ],
    reactions: [
      {
        id: 'react-1',
        userId: 'preview-self',
        symbol: '❤️',
        createdAt: '2026-11-24T16:00:00.000Z',
      },
    ],
    createdAt: '2026-11-24T15:36:00.000Z',
    updatedAt: '2026-11-24T15:36:00.000Z',
  };

  const m2: SharedMemoryItem = {
    id: 'preview-mem-2',
    connectionId: 'preview-conn',
    createdBy: 'preview-self',
    creatorName: 'You',
    albumId: 'preview-alb-1',
    memoryType: 'doodle',
    doodleId: 'preview-doodle-1',
    title: 'Saved moon & stars doodle',
    caption: 'Saved directly from a received evening doodle.',
    personalNote: null,
    memoryDate: '2026-10-18',
    isImportantDate: false,
    media: [],
    reactions: [
      {
        id: 'react-2',
        userId: 'preview-partner',
        symbol: '✨',
        createdAt: '2026-10-18T21:15:00.000Z',
      },
    ],
    createdAt: '2026-10-18T21:10:00.000Z',
    updatedAt: '2026-10-18T21:10:00.000Z',
  };

  return {
    loaded: true,
    memories: [m1, m2],
    albums: [
      {
        id: 'preview-alb-1',
        connectionId: 'preview-conn',
        createdBy: 'preview-partner',
        title: 'Cozy Weekends',
        description: 'Cafe stops, rainy walks, and little doodles we saved.',
        coverMediaId: 'preview-media-1',
        coverThumbnailPath: 'preview-conn/preview-partner/op-sample-1_thumb.jpg',
        itemCount: 2,
        linkedMemoryIds: ['preview-mem-1', 'preview-mem-2'],
        createdAt: '2026-10-19T10:00:00.000Z',
        updatedAt: '2026-11-24T15:40:00.000Z',
      },
    ],
    dates: [
      {
        id: 'preview-date-1',
        connectionId: 'preview-conn',
        createdBy: 'preview-self',
        memoryId: null,
        title: 'First coffee at Cedar Street',
        description: 'Where we talked until the shop closed.',
        eventDate: '2024-09-14',
        category: 'first_meeting',
        isRecurringYearly: true,
        createdAt: '2026-10-01T08:00:00.000Z',
      },
    ],
    trash: [],
    trashedMemoryBackups: {},
    uploadTask: null,
  };
}

let sessionPreviewState: LocalPreviewSnapshot | null = null;

function SampleMediaCardSvg({ variant, label }: { variant: number; label: string }) {
  return (
    <div
      className="flex w-32 shrink-0 flex-col overflow-hidden rounded-[18px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] shadow-xs"
      aria-label={label}
    >
      <DooduoLandscapeThumb variant={variant} className="h-24 w-full" />
      <span className="truncate px-2.5 py-1.5 text-[11px] font-bold text-[var(--dooduo-ink)]">
        {label}
      </span>
    </div>
  );
}

export function SharedMemoriesPreview() {
  const supabaseBundle = getSupabaseBundle();
  const [section, setSection] = useState<MemoriesSection>('timeline');
  const [state, setState] = useState<LocalPreviewSnapshot>(
    () =>
      sessionPreviewState ?? {
        loaded: false,
        memories: [],
        albums: [],
        dates: [],
        trash: [],
        trashedMemoryBackups: {},
        uploadTask: null,
      }
  );

  // Inline composer controls
  const [composerOpen, setComposerOpen] = useState(false);
  const [memTitle, setMemTitle] = useState('');
  const [memDate, setMemDate] = useState('2026-11-29');
  const [memCaption, setMemCaption] = useState('');
  const [memNote, setMemNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Album composer & filter
  const [albumTitle, setAlbumTitle] = useState('');
  const [albumError, setAlbumError] = useState<string | null>(null);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);

  // Important date composer
  const [dateTitle, setDateTitle] = useState('');
  const [dateValue, setDateValue] = useState('2026-12-12');
  const [dateCategory, setDateCategory] = useState<ImportantDateCategory>('anniversary');
  const [dateError, setDateError] = useState<string | null>(null);

  const commitState = (updater: (prev: LocalPreviewSnapshot) => LocalPreviewSnapshot) => {
    setState((prev) => {
      const next = updater(prev);
      sessionPreviewState = next;
      return next;
    });
  };

  const handleLoadPreview = () => {
    const sample = createInitialSampleSnapshot();
    sessionPreviewState = sample;
    setState(sample);
  };

  const filteredMemories = useMemo(() => {
    if (!selectedAlbumId) return state.memories;
    const album = state.albums.find((a) => a.id === selectedAlbumId);
    if (!album) return state.memories;
    return state.memories.filter((m) => album.linkedMemoryIds.includes(m.id));
  }, [state.memories, state.albums, selectedAlbumId]);

  const timelineGroups = useMemo(
    () => groupMemoriesByMonthYear(filteredMemories),
    [filteredMemories]
  );

  const handleSimulateInterruptedUpload = () => {
    commitState((prev) => ({
      ...prev,
      uploadTask: {
        clientOperationId: 'op-preview-retry-001',
        localUri: 'local://compressed-photo.jpg',
        compressedUri: 'local://compressed-photo-1600.jpg',
        thumbnailUri: 'local://compressed-photo-480.jpg',
        mimeType: 'image/jpeg',
        byteSize: 342_000,
        width: 1600,
        height: 1200,
        caption: 'Evening walk photo',
        albumId: null,
        memoryId: null,
        status: 'failed',
        progress: 65,
        attempts: 1,
        errorMessage:
          'Connection dropped during private bucket upload. Operation ID preserved for duplicate-free retry.',
        uploadedMedia: null,
      },
    }));
  };

  const handleRetryPreviewUpload = () => {
    commitState((prev) => {
      if (!prev.uploadTask) return prev;
      return {
        ...prev,
        uploadTask: {
          ...prev.uploadTask,
          status: 'uploaded',
          progress: 100,
          attempts: prev.uploadTask.attempts + 1,
          errorMessage: null,
          uploadedMedia: {
            id: `preview-media-${Date.now()}`,
            connectionId: 'preview-conn',
            uploaderId: 'preview-self',
            clientOperationId: prev.uploadTask.clientOperationId,
            storagePath: `preview-conn/preview-self/${prev.uploadTask.clientOperationId}.jpg`,
            thumbnailPath: `preview-conn/preview-self/${prev.uploadTask.clientOperationId}_thumb.jpg`,
            mimeType: 'image/jpeg',
            byteSize: prev.uploadTask.byteSize,
            width: prev.uploadTask.width,
            height: prev.uploadTask.height,
            caption: prev.uploadTask.caption,
            createdAt: PREVIEW_SERVER_NOW,
          },
        },
      };
    });
  };

  const handleCreateMemory = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateMemoryInput({
      title: memTitle,
      caption: memCaption,
      personalNote: memNote,
      memoryDate: memDate,
    });
    if (!check.valid) {
      setFormError(check.errors[0] ?? 'Please check memory fields.');
      return;
    }
    setFormError(null);

    const attachedMedia = state.uploadTask?.uploadedMedia ? [state.uploadTask.uploadedMedia] : [];
    const created: SharedMemoryItem = {
      id: `preview-mem-${Date.now()}`,
      connectionId: 'preview-conn',
      createdBy: 'preview-self',
      creatorName: 'You',
      albumId: selectedAlbumId,
      memoryType: attachedMedia.length > 0 ? 'photo' : 'note',
      doodleId: null,
      title: memTitle.trim(),
      caption: memCaption.trim() || null,
      personalNote: memNote.trim() || null,
      memoryDate: memDate.trim(),
      isImportantDate: false,
      media: attachedMedia,
      reactions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    commitState((prev) => ({
      ...prev,
      memories: [created, ...prev.memories],
      uploadTask: null,
    }));

    setMemTitle('');
    setMemCaption('');
    setMemNote('');
    setComposerOpen(false);
  };

  const handleToggleReaction = (memoryId: string, symbol: string) => {
    commitState((prev) => ({
      ...prev,
      memories: prev.memories.map((mem) => {
        if (mem.id !== memoryId) return mem;
        const exists = mem.reactions.some(
          (r) => r.userId === 'preview-self' && r.symbol === symbol
        );
        return {
          ...mem,
          reactions: exists
            ? mem.reactions.filter((r) => !(r.userId === 'preview-self' && r.symbol === symbol))
            : [
                ...mem.reactions,
                {
                  id: `r-${Date.now()}`,
                  userId: 'preview-self',
                  symbol,
                  createdAt: new Date().toISOString(),
                },
              ],
        };
      }),
    }));
  };

  const handleMoveMemoryToTrash = (memory: SharedMemoryItem) => {
    const purgeMs = Date.parse(PREVIEW_SERVER_NOW) + TRASH_RETENTION_DAYS * 86400 * 1000;
    const trashRow: TrashRecordItem = {
      itemKind: 'memory',
      id: memory.id,
      title: memory.title,
      caption: memory.caption,
      memoryDate: memory.memoryDate,
      deletedAt: PREVIEW_SERVER_NOW,
      deletedBy: 'preview-self',
      deletedByName: 'You',
      purgeAfter: new Date(purgeMs).toISOString(),
      remainingSeconds: TRASH_RETENTION_DAYS * 86400,
      isExpired: false,
    };

    commitState((prev) => ({
      ...prev,
      memories: prev.memories.filter((m) => m.id !== memory.id),
      trash: [trashRow, ...prev.trash],
      trashedMemoryBackups: {
        ...prev.trashedMemoryBackups,
        [memory.id]: memory,
      },
    }));
  };

  const handleRestoreFromTrash = (trashItem: TrashRecordItem) => {
    commitState((prev) => {
      const backup = prev.trashedMemoryBackups[trashItem.id];
      const nextBackups = { ...prev.trashedMemoryBackups };
      delete nextBackups[trashItem.id];
      return {
        ...prev,
        memories: backup ? [backup, ...prev.memories] : prev.memories,
        trash: prev.trash.filter((t) => t.id !== trashItem.id),
        trashedMemoryBackups: nextBackups,
      };
    });
  };

  const handleCreateAlbum = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateAlbumInput({ title: albumTitle });
    if (!check.valid) {
      setAlbumError(check.errors[0] ?? 'Enter a valid album title.');
      return;
    }
    setAlbumError(null);
    commitState((prev) => ({
      ...prev,
      albums: [
        {
          id: `preview-alb-${Date.now()}`,
          connectionId: 'preview-conn',
          createdBy: 'preview-self',
          title: albumTitle.trim(),
          description: 'Zero file duplication · links existing shared photos & memories.',
          coverMediaId: null,
          coverThumbnailPath: null,
          itemCount: prev.memories[0] ? 1 : 0,
          linkedMemoryIds: prev.memories[0] ? [prev.memories[0].id] : [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        ...prev.albums,
      ],
    }));
    setAlbumTitle('');
  };

  const handleDeleteAlbumSafely = (albumId: string) => {
    if (selectedAlbumId === albumId) setSelectedAlbumId(null);
    commitState((prev) => ({
      ...prev,
      albums: prev.albums.filter((a) => a.id !== albumId),
    }));
  };

  const handleCreateDate = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateImportantDateInput({
      title: dateTitle,
      eventDate: dateValue,
      category: dateCategory,
    });
    if (!check.valid) {
      setDateError(check.errors[0] ?? 'Enter a valid date and title.');
      return;
    }
    setDateError(null);
    commitState((prev) => ({
      ...prev,
      dates: [
        {
          id: `preview-date-${Date.now()}`,
          connectionId: 'preview-conn',
          createdBy: 'preview-self',
          memoryId: null,
          title: dateTitle.trim(),
          description: null,
          eventDate: dateValue.trim(),
          category: dateCategory,
          isRecurringYearly: true,
          createdAt: new Date().toISOString(),
        },
        ...prev.dates,
      ],
    }));
    setDateTitle('');
  };

  return (
    <div className="space-y-4" data-testid="phase6-memories-preview">
      {/* Sub-navigation tabs matching Board 7 Memory lane dark-plum active pill */}
      <div
        role="tablist"
        aria-label="Memories sections"
        className="grid grid-cols-4 gap-1 rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] p-1 shadow-xs"
      >
        {(
          [
            { id: 'timeline', label: 'Timeline' },
            { id: 'albums', label: 'Albums' },
            { id: 'dates', label: 'Dates' },
            { id: 'trash', label: `Trash (${state.trash.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={section === tab.id}
            onClick={() => setSection(tab.id)}
            className={`min-h-[36px] rounded-full px-2 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
              section === tab.id
                ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Honest Supabase status vs explicit local design preview gate */}
      {!state.loaded ? (
        <div className="dooduo-card flex flex-col items-center space-y-4 rounded-[28px] p-6 text-center">
          <DooduoBlob tone="mint" className="h-14 w-14" />
          <div className="space-y-1.5">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-[var(--dooduo-mint-soft)] px-3 py-1 text-[11px] font-bold text-[var(--dooduo-mint-ink)]">
              <Images className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Phase 6 · Photos &amp; Shared Memories</span>
            </p>
            <h2 className="font-display text-xl font-extrabold text-[var(--dooduo-ink)]">
              {supabaseBundle.env.isConfigured
                ? 'No shared memories synced yet'
                : 'Private shared memories ready'}
            </h2>
            <p className="text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
              {supabaseBundle.env.isConfigured
                ? 'Sign in and pair with your partner to upload compressed photos to the private media bucket.'
                : 'Live Supabase credentials are not configured in this browser preview. Native compression, private Storage uploads, and Migration 007 RPCs live in /mobile/ and /supabase/.'}
            </p>
          </div>

          <button
            type="button"
            onClick={handleLoadPreview}
            className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 text-sm font-bold cursor-pointer"
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            <span>Load local design preview</span>
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-[var(--dooduo-ink-muted)]">
            <span>
              Local design preview · Native photo picker &amp; Storage live in /mobile/
            </span>
            {section === 'timeline' && (
              <button
                type="button"
                onClick={() => setComposerOpen((v) => !v)}
                className="dooduo-btn-primary inline-flex min-h-[36px] items-center gap-1.5 px-4 text-xs font-bold cursor-pointer"
              >
                <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{composerOpen ? 'Close form' : 'Add memory'}</span>
              </button>
            )}
          </div>

          {/* TIMELINE VIEW (Board 7 Memory timeline Polaroid cards) */}
          {section === 'timeline' && (
            <div className="space-y-4">
              {selectedAlbumId && (
                <div className="flex items-center justify-between rounded-2xl bg-[var(--dooduo-lavender-soft)] px-3.5 py-2.5 text-xs">
                  <span className="font-semibold text-[var(--dooduo-lavender-ink)]">
                    Filtered by album ·{' '}
                    {state.albums.find((a) => a.id === selectedAlbumId)?.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedAlbumId(null)}
                    className="font-bold text-[var(--dooduo-accent)] hover:underline cursor-pointer"
                  >
                    Show all
                  </button>
                </div>
              )}

              {/* Upload failure + idempotent retry status banner */}
              {state.uploadTask && (
                <div className="rounded-[22px] border border-[var(--dooduo-border)] bg-[var(--dooduo-peach-soft)] p-3.5 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[var(--dooduo-peach-ink)]">
                      {state.uploadTask.status === 'failed'
                        ? `Upload paused (${state.uploadTask.progress}%)`
                        : 'Compressed photo ready to attach (100%)'}
                    </span>
                    <span className="tabular-nums font-semibold text-[var(--dooduo-peach-ink)]">
                      Attempt {state.uploadTask.attempts}
                    </span>
                  </div>
                  {state.uploadTask.errorMessage && (
                    <p className="text-[var(--dooduo-peach-ink)]/85">
                      {state.uploadTask.errorMessage}
                    </p>
                  )}
                  {state.uploadTask.status === 'failed' && (
                    <button
                      type="button"
                      onClick={handleRetryPreviewUpload}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[var(--dooduo-surface)] px-3.5 font-bold text-[var(--dooduo-ink)] shadow-xs hover:opacity-90 cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retry upload</span>
                    </button>
                  )}
                </div>
              )}

              {/* New Memory Composer (Board 6 Caption and details) */}
              {composerOpen && (
                <form
                  onSubmit={handleCreateMemory}
                  className="dooduo-card space-y-3 rounded-[24px] p-4"
                >
                  <p className="font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
                    Create shared memory
                  </p>
                  {formError && (
                    <p role="alert" className="rounded-xl bg-[var(--dooduo-blush-soft)] px-3 py-2 text-xs font-medium text-[var(--dooduo-blush-ink)]">
                      {formError}
                    </p>
                  )}
                  <div className="space-y-1">
                    <label
                      htmlFor="p6-mem-title"
                      className="block text-xs font-bold text-[var(--dooduo-ink)]"
                    >
                      Memory title
                    </label>
                    <input
                      id="p6-mem-title"
                      type="text"
                      value={memTitle}
                      onChange={(e) => setMemTitle(e.target.value)}
                      placeholder="e.g. Late night dumplings"
                      className="min-h-[42px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-xs text-[var(--dooduo-ink)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="p6-mem-date"
                      className="block text-xs font-bold text-[var(--dooduo-ink)]"
                    >
                      Date (YYYY-MM-DD)
                    </label>
                    <input
                      id="p6-mem-date"
                      type="text"
                      value={memDate}
                      onChange={(e) => setMemDate(e.target.value)}
                      placeholder="2026-11-29"
                      className="min-h-[42px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-xs text-[var(--dooduo-ink)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="p6-mem-caption"
                      className="block text-xs font-bold text-[var(--dooduo-ink)]"
                    >
                      Caption
                    </label>
                    <input
                      id="p6-mem-caption"
                      type="text"
                      value={memCaption}
                      onChange={(e) => setMemCaption(e.target.value)}
                      placeholder="A short note about this moment"
                      className="min-h-[42px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-xs text-[var(--dooduo-ink)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="p6-mem-note"
                      className="block text-xs font-bold text-[var(--dooduo-ink)]"
                    >
                      Personal note (optional)
                    </label>
                    <input
                      id="p6-mem-note"
                      type="text"
                      value={memNote}
                      onChange={(e) => setMemNote(e.target.value)}
                      placeholder="Just between the two of us"
                      className="min-h-[42px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-xs text-[var(--dooduo-ink)]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSimulateInterruptedUpload}
                      className="dooduo-btn-outline inline-flex min-h-[40px] items-center gap-1.5 px-3.5 text-xs font-bold cursor-pointer"
                    >
                      Test upload retry
                    </button>
                    <button
                      type="submit"
                      className="dooduo-btn-primary inline-flex min-h-[40px] flex-1 items-center justify-center px-4 text-xs font-bold cursor-pointer"
                    >
                      Save memory
                    </button>
                  </div>
                </form>
              )}

              {/* Grouped Chronological Memories */}
              {timelineGroups.length === 0 ? (
                <div className="dooduo-card rounded-[24px] p-5 text-center text-xs text-[var(--dooduo-ink-muted)]">
                  No active memories in this view. Add a memory or restore an item from Trash.
                </div>
              ) : (
                timelineGroups.map((group) => (
                  <div key={group.groupKey} className="space-y-3">
                    <h3 className="px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--dooduo-ink-muted)]">
                      {group.label}
                    </h3>
                    {group.memories.map((mem, memIdx) => {
                      const tapeTone =
                        memIdx % 3 === 0
                          ? 'bg-[var(--dooduo-mint-soft)]'
                          : memIdx % 3 === 1
                          ? 'bg-[var(--dooduo-blush-soft)]'
                          : 'bg-[var(--dooduo-lavender-soft)]';
                      return (
                        <article
                          key={mem.id}
                          className="dooduo-card relative space-y-2.5 rounded-[24px] p-4 pt-5"
                        >
                          {/* Subtle Polaroid washi-tape accent matching Board 7 Memory timeline */}
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none absolute -top-1.5 left-1/2 h-3 w-12 -translate-x-1/2 -rotate-1 rounded-xs opacity-90 ${tapeTone}`}
                          />

                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[11px] font-medium text-[var(--dooduo-ink-muted)]">
                                <span>{formatDateOnlyHuman(mem.memoryDate)}</span>
                                <span aria-hidden="true"> · </span>
                                <span>Added by {mem.creatorName}</span>
                                {mem.media.length > 0 && (
                                  <>
                                    <span aria-hidden="true"> · </span>
                                    <span className="tabular-nums">
                                      {mem.media.length} photo{mem.media.length > 1 ? 's' : ''}
                                    </span>
                                  </>
                                )}
                              </p>
                              <h4 className="mt-0.5 font-display text-base font-extrabold text-[var(--dooduo-ink)]">
                                {mem.title}
                              </h4>
                            </div>
                            <button
                              type="button"
                              aria-label={`Move ${mem.title} to trash`}
                              onClick={() => handleMoveMemoryToTrash(mem)}
                              className="inline-flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-full text-[var(--dooduo-ink-muted)] hover:bg-[var(--dooduo-blush-soft)] hover:text-[var(--dooduo-blush-ink)] cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>

                          {mem.media.length > 0 && (
                            <div className="flex gap-2.5 overflow-x-auto pb-1">
                              {mem.media.map((med, idx) => (
                                <SampleMediaCardSvg
                                  key={med.id}
                                  variant={memIdx + idx}
                                  label={med.caption ?? 'Compressed photo'}
                                />
                              ))}
                            </div>
                          )}

                          {mem.caption && (
                            <p className="text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
                              {mem.caption}
                            </p>
                          )}
                          {mem.personalNote && (
                            <p className="rounded-2xl bg-[var(--dooduo-canvas)] px-3.5 py-2 text-xs italic text-[var(--dooduo-ink)]">
                              “{mem.personalNote}”
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {MEMORY_REACTION_SYMBOLS.map((sym) => {
                              const count = mem.reactions.filter((r) => r.symbol === sym).length;
                              const mine = mem.reactions.some(
                                (r) => r.userId === 'preview-self' && r.symbol === sym
                              );
                              return (
                                <button
                                  key={sym}
                                  type="button"
                                  aria-label={`React ${sym} to ${mem.title}`}
                                  aria-pressed={mine}
                                  onClick={() => handleToggleReaction(mem.id, sym)}
                                  className={`inline-flex min-h-[32px] items-center gap-1 rounded-full border px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                                    mine
                                      ? 'border-[var(--dooduo-accent-border)] bg-[var(--dooduo-blush-soft)] text-[var(--dooduo-ink)]'
                                      : 'border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
                                  }`}
                                >
                                  <span>{sym}</span>
                                  {count > 0 && <span className="tabular-nums">{count}</span>}
                                </button>
                              );
                            })}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          )}

          {/* ALBUMS VIEW (Board 7 Albums 2-column grid with pastel covers) */}
          {section === 'albums' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                {state.albums.map((album, idx) => (
                  <div
                    key={album.id}
                    className="dooduo-card flex flex-col overflow-hidden rounded-[22px]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAlbumId(album.id);
                        setSection('timeline');
                      }}
                      className="text-left cursor-pointer group"
                    >
                      <DooduoLandscapeThumb variant={idx + 1} className="h-24 w-full" />
                      <div className="px-3 pt-2.5 pb-1">
                        <p className="truncate font-display text-sm font-extrabold text-[var(--dooduo-ink)] group-hover:text-[var(--dooduo-accent)]">
                          {album.title}
                        </p>
                        <p className="text-[11px] font-medium text-[var(--dooduo-ink-muted)] tabular-nums">
                          {album.linkedMemoryIds.length} linked
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center justify-between px-3 pb-2.5 pt-1">
                      <span className="text-[10px] text-[var(--dooduo-ink-muted)]">
                        Originals preserved
                      </span>
                      <button
                        type="button"
                        aria-label={`Delete album ${album.title}`}
                        onClick={() => handleDeleteAlbumSafely(album.id)}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--dooduo-ink-muted)] hover:bg-[var(--dooduo-blush-soft)] hover:text-[var(--dooduo-blush-ink)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleCreateAlbum}
                className="dooduo-card space-y-2.5 rounded-[24px] p-4"
              >
                <label
                  htmlFor="p6-album-title"
                  className="block text-xs font-bold text-[var(--dooduo-ink)]"
                >
                  New shared album
                </label>
                {albumError && (
                  <p role="alert" className="text-xs font-medium text-[var(--dooduo-blush-ink)]">
                    {albumError}
                  </p>
                )}
                <div className="flex gap-2">
                  <input
                    id="p6-album-title"
                    type="text"
                    value={albumTitle}
                    onChange={(e) => setAlbumTitle(e.target.value)}
                    placeholder="e.g. Autumn Walks"
                    className="min-h-[42px] flex-1 rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-xs text-[var(--dooduo-ink)]"
                  />
                  <button
                    type="submit"
                    className="dooduo-btn-primary inline-flex min-h-[42px] shrink-0 items-center gap-1.5 px-4 text-xs font-bold cursor-pointer"
                  >
                    <FolderHeart className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Create</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* IMPORTANT DATES VIEW */}
          {section === 'dates' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreateDate}
                className="dooduo-card space-y-2.5 rounded-[24px] p-4"
              >
                <p className="font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
                  Add important date
                </p>
                {dateError && (
                  <p role="alert" className="text-xs font-medium text-[var(--dooduo-blush-ink)]">
                    {dateError}
                  </p>
                )}
                <div className="space-y-1">
                  <label
                    htmlFor="p6-date-title"
                    className="block text-xs font-bold text-[var(--dooduo-ink)]"
                  >
                    Milestone title
                  </label>
                  <input
                    id="p6-date-title"
                    type="text"
                    value={dateTitle}
                    onChange={(e) => setDateTitle(e.target.value)}
                    placeholder="e.g. First train trip together"
                    className="min-h-[42px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-xs text-[var(--dooduo-ink)]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="p6-date-val"
                      className="block text-xs font-bold text-[var(--dooduo-ink)]"
                    >
                      Date (YYYY-MM-DD)
                    </label>
                    <input
                      id="p6-date-val"
                      type="text"
                      value={dateValue}
                      onChange={(e) => setDateValue(e.target.value)}
                      className="min-h-[42px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-xs text-[var(--dooduo-ink)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="p6-date-cat"
                      className="block text-xs font-bold text-[var(--dooduo-ink)]"
                    >
                      Category
                    </label>
                    <select
                      id="p6-date-cat"
                      value={dateCategory}
                      onChange={(e) => setDateCategory(e.target.value as ImportantDateCategory)}
                      className="min-h-[42px] w-full rounded-[14px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3 text-xs text-[var(--dooduo-ink)]"
                    >
                      {IMPORTANT_DATE_CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <button
                  type="submit"
                  className="dooduo-btn-primary inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 px-4 text-xs font-bold cursor-pointer"
                >
                  <CalendarHeart className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save date</span>
                </button>
              </form>

              <div className="space-y-2.5">
                {state.dates.map((item) => (
                  <div
                    key={item.id}
                    className="dooduo-card flex items-center gap-3 rounded-[22px] p-4"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--dooduo-blush-soft)] text-[var(--dooduo-accent)]">
                      <CalendarHeart className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-[var(--dooduo-ink-muted)]">
                        <span>{formatDateOnlyHuman(item.eventDate)}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="capitalize">{item.category.replace('_', ' ')}</span>
                      </p>
                      <h4 className="mt-0.5 font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
                        {item.title}
                      </h4>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 30-DAY RECOVERABLE TRASH VIEW (Board 7 Shared trash) */}
          {section === 'trash' && (
            <div className="space-y-3">
              <div className="rounded-[20px] bg-[var(--dooduo-peach-soft)] px-4 py-3 text-xs font-medium leading-relaxed text-[var(--dooduo-peach-ink)]">
                Deleted memories stay recoverable for 30 days (server UTC clock) and show who
                deleted each item. Permanent purge runs strictly on the server after expiration.
              </div>

              {state.trash.length === 0 ? (
                <div className="dooduo-card rounded-[24px] p-5 text-center text-xs text-[var(--dooduo-ink-muted)]">
                  Trash is empty. Move a memory to trash from Timeline to preview 30-day recovery.
                </div>
              ) : (
                state.trash.map((item, idx) => {
                  const retention = computeTrashRetentionStatus({
                    deletedAtIso: item.deletedAt,
                    purgeAfterIso: item.purgeAfter,
                    serverNowIso: PREVIEW_SERVER_NOW,
                  });
                  return (
                    <div
                      key={item.id}
                      className="dooduo-card flex items-center justify-between gap-3 rounded-[22px] p-3.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="h-11 w-11 shrink-0 overflow-hidden rounded-2xl">
                          <DooduoLandscapeThumb variant={idx} className="h-full w-full" />
                        </div>
                        <div className="min-w-0">
                          <h4 className="truncate font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
                            {item.title}
                          </h4>
                          <p className="text-[11px] text-[var(--dooduo-ink-muted)]">
                            <span>Deleted by {item.deletedByName}</span>
                            <span aria-hidden="true"> · </span>
                            <span>{retention.label}</span>
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRestoreFromTrash(item)}
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 text-xs font-bold text-[var(--dooduo-ink)] hover:bg-[var(--dooduo-mint-soft)] cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Restore</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

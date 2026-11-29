import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  CalendarHeart,
  Camera,
  FolderHeart,
  ImagePlus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react-native';
import { DOODUO_THEMES } from '../../../src/shared/theme/tokens';
import {
  IMPORTANT_DATE_CATEGORIES,
  MEMORY_REACTION_SYMBOLS,
  type ImportantDateCategory,
  type ImportantDateItem,
  type PhotoUploadTask,
  type SharedAlbumItem,
  type SharedMemoryItem,
  type TrashRecordItem,
} from '../../../src/shared/memories/types';
import {
  computeTrashRetentionStatus,
  formatDateOnlyHuman,
  groupMemoriesByMonthYear,
} from '../../../src/shared/memories/memoriesEngine';
import { useMobileAuth } from '../../src/providers/AuthProvider';
import {
  createImportantDate,
  createSharedAlbum,
  createSharedMemory,
  deleteSharedAlbumSafely,
  executePhotoUploadTask,
  fetchImportantDates,
  fetchMemoryTimeline,
  fetchSharedAlbums,
  fetchTrashItems,
  getPendingUploads,
  pickPhotoAsset,
  preparePhotoUploadTask,
  resolvePrivateMediaUrl,
  restoreMediaFromTrash,
  restoreMemoryFromTrash,
  softDeleteMemory,
  subscribeToMemoriesRealtime,
  toggleMemoryReaction,
} from '../../src/lib/memoriesService';

type SectionTab = 'timeline' | 'albums' | 'dates' | 'trash';

function todayDateOnly(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function MemoriesScreen() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const palette = DOODUO_THEMES[scheme];
  const { session, connectionState } = useMobileAuth();

  const connectionId =
    connectionState?.connection?.status === 'active' ? connectionState.connection.id : null;
  const userId = session?.user?.id ?? null;

  const [section, setSection] = useState<SectionTab>('timeline');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [memories, setMemories] = useState<SharedMemoryItem[]>([]);
  const [albums, setAlbums] = useState<SharedAlbumItem[]>([]);
  const [dates, setDates] = useState<ImportantDateItem[]>([]);
  const [trashItems, setTrashItems] = useState<TrashRecordItem[]>([]);
  const [serverNowIso, setServerNowIso] = useState<string>(new Date().toISOString());
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [uploadQueue, setUploadQueue] = useState<PhotoUploadTask[]>([]);

  // Composer modal state
  const [composerOpen, setComposerOpen] = useState(false);
  const [memoryTitle, setMemoryTitle] = useState('');
  const [memoryCaption, setMemoryCaption] = useState('');
  const [memoryNote, setMemoryNote] = useState('');
  const [memoryDate, setMemoryDate] = useState(todayDateOnly());
  const [attachedMediaIds, setAttachedMediaIds] = useState<string[]>([]);
  const [savingMemory, setSavingMemory] = useState(false);

  // Album composer state
  const [newAlbumTitle, setNewAlbumTitle] = useState('');
  // Date composer state
  const [newDateTitle, setNewDateTitle] = useState('');
  const [newDateValue, setNewDateValue] = useState(todayDateOnly());
  const [newDateCategory, setNewDateCategory] = useState<ImportantDateCategory>('special_moment');

  const loadAll = useCallback(async () => {
    if (!connectionId) {
      setLoading(false);
      return;
    }
    try {
      setErrorMsg(null);
      const [tl, albs, impDates, trash, pending] = await Promise.all([
        fetchMemoryTimeline({ connectionId, limit: 30 }),
        fetchSharedAlbums(connectionId),
        fetchImportantDates(connectionId),
        fetchTrashItems(),
        getPendingUploads(),
      ]);

      setMemories(tl.items);
      setAlbums(albs);
      setDates(impDates);
      setTrashItems(trash.items);
      setServerNowIso(trash.serverNow);
      setUploadQueue(pending);

      // Hydrate short-lived private signed URLs for thumbnails
      const paths = new Set<string>();
      for (const mem of tl.items) {
        for (const med of mem.media) {
          paths.add(med.thumbnailPath ?? med.storagePath);
        }
      }
      const nextMap: Record<string, string> = {};
      await Promise.all(
        Array.from(paths).map(async (p) => {
          const url = await resolvePrivateMediaUrl(p);
          if (url) nextMap[p] = url;
        })
      );
      setSignedUrls((prev) => ({ ...prev, ...nextMap }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load shared memories.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [connectionId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!connectionId) return;
    return subscribeToMemoriesRealtime(connectionId, () => {
      void loadAll();
    });
  }, [connectionId, loadAll]);

  const timelineGroups = useMemo(() => groupMemoriesByMonthYear(memories), [memories]);

  const handlePickAndUploadPhoto = async (source: 'library' | 'camera') => {
    if (!connectionId || !userId) return;
    try {
      setErrorMsg(null);
      const asset = await pickPhotoAsset(source);
      if (!asset) return;

      const task = await preparePhotoUploadTask({ asset });
      setUploadQueue((prev) => [task, ...prev.filter((t) => t.clientOperationId !== task.clientOperationId)]);

      const result = await executePhotoUploadTask({
        task,
        connectionId,
        uploaderId: userId,
        onProgress: (updated) => {
          setUploadQueue((prev) => [
            updated,
            ...prev.filter((t) => t.clientOperationId !== updated.clientOperationId),
          ]);
        },
      });

      if (result.status === 'uploaded' && result.uploadedMedia) {
        setAttachedMediaIds((prev) => [...prev, result.uploadedMedia!.id]);
        setUploadQueue((prev) => prev.filter((t) => t.clientOperationId !== result.clientOperationId));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Photo selection failed.');
    }
  };

  const handleRetryUpload = async (task: PhotoUploadTask) => {
    if (!connectionId || !userId) return;
    const result = await executePhotoUploadTask({
      task,
      connectionId,
      uploaderId: userId,
      onProgress: (updated) => {
        setUploadQueue((prev) => [
          updated,
          ...prev.filter((t) => t.clientOperationId !== updated.clientOperationId),
        ]);
      },
    });
    if (result.status === 'uploaded' && result.uploadedMedia) {
      setAttachedMediaIds((prev) => [...prev, result.uploadedMedia!.id]);
      setUploadQueue((prev) => prev.filter((t) => t.clientOperationId !== result.clientOperationId));
      void loadAll();
    }
  };

  const handleSaveMemory = async () => {
    setSavingMemory(true);
    setErrorMsg(null);
    try {
      await createSharedMemory({
        title: memoryTitle,
        caption: memoryCaption,
        personalNote: memoryNote,
        memoryDate,
        mediaIds: attachedMediaIds,
        memoryType: attachedMediaIds.length > 0 ? 'photo' : 'note',
      });
      setComposerOpen(false);
      setMemoryTitle('');
      setMemoryCaption('');
      setMemoryNote('');
      setAttachedMediaIds([]);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save memory.');
    } finally {
      setSavingMemory(false);
    }
  };

  const handleCreateAlbum = async () => {
    if (!newAlbumTitle.trim()) return;
    try {
      setErrorMsg(null);
      await createSharedAlbum(newAlbumTitle);
      setNewAlbumTitle('');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create album.');
    }
  };

  const handleCreateImportantDate = async () => {
    if (!newDateTitle.trim()) return;
    try {
      setErrorMsg(null);
      await createImportantDate({
        title: newDateTitle,
        eventDate: newDateValue,
        category: newDateCategory,
        isRecurringYearly: true,
      });
      setNewDateTitle('');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save important date.');
    }
  };

  if (!connectionId) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: palette.bg }]}>
        <View style={styles.emptyWrap}>
          <Text style={[styles.heading, { color: palette.ink }]}>Shared Memories</Text>
          <Text style={[styles.body, { color: palette.inkMuted }]}>
            Pair with your person first to unlock your private two-person photo timeline, shared
            albums, important dates, and 30-day recoverable trash.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: palette.bg }]}>
      <View style={[styles.header, { borderBottomColor: palette.border }]}>
        <View>
          <Text style={[styles.heading, { color: palette.ink }]}>Memories</Text>
          <Text style={[styles.meta, { color: palette.inkMuted }]}>
            Private to your two-person space · Signed URLs only
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Create shared memory"
          onPress={() => setComposerOpen(true)}
          style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
        >
          <ImagePlus size={16} color="#FFFFFF" />
          <Text style={styles.primaryBtnText}>New</Text>
        </Pressable>
      </View>

      <View
        style={[
          styles.segmentRow,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        {(['timeline', 'albums', 'dates', 'trash'] as const).map((tab) => {
          const active = section === tab;
          return (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setSection(tab)}
              style={[
                styles.segmentBtn,
                active && { backgroundColor: palette.ink },
              ]}
            >
              <Text
                style={[
                  styles.segmentText,
                  { color: active ? palette.surface : palette.inkMuted },
                ]}
              >
                {tab === 'timeline'
                  ? 'Timeline'
                  : tab === 'albums'
                    ? 'Albums'
                    : tab === 'dates'
                      ? 'Dates'
                      : `Trash (${trashItems.length})`}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {errorMsg && (
        <View style={[styles.banner, { backgroundColor: palette.blushSoft }]}>
          <Text style={[styles.bannerText, { color: palette.ink }]}>{errorMsg}</Text>
        </View>
      )}

      {uploadQueue.length > 0 && (
        <View style={[styles.banner, { backgroundColor: palette.peachSoft }]}>
          {uploadQueue.map((task) => (
            <View key={task.clientOperationId} style={styles.queueRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: palette.ink }]}>
                  {task.status === 'failed'
                    ? 'Upload interrupted'
                    : `Uploading photo (${task.progress}%)`}
                </Text>
                {task.errorMessage && (
                  <Text style={[styles.meta, { color: palette.inkMuted }]}>
                    {task.errorMessage}
                  </Text>
                )}
              </View>
              {task.status === 'failed' && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Retry photo upload"
                  onPress={() => void handleRetryUpload(task)}
                  style={[styles.secondaryBtn, { borderColor: palette.border }]}
                >
                  <RefreshCw size={14} color={palette.ink} />
                  <Text style={[styles.secondaryBtnText, { color: palette.ink }]}>Retry</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadAll();
            }}
          />
        }
      >
        {loading ? (
          <View style={styles.centerState}>
            <ActivityIndicator color={palette.accent} />
            <Text style={[styles.meta, { color: palette.inkMuted }]}>
              Loading your shared memories...
            </Text>
          </View>
        ) : section === 'timeline' ? (
          timelineGroups.length === 0 ? (
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.cardTitle, { color: palette.ink }]}>No shared memories yet</Text>
              <Text style={[styles.body, { color: palette.inkMuted }]}>
                Upload a photo, write a short note, or save a received doodle to begin your
                chronological timeline together.
              </Text>
            </View>
          ) : (
            timelineGroups.map((group) => (
              <View key={group.groupKey} style={styles.groupBlock}>
                <Text style={[styles.groupHeader, { color: palette.inkMuted }]}>{group.label}</Text>
                {group.memories.map((mem) => (
                  <View
                    key={mem.id}
                    style={[
                      styles.card,
                      { backgroundColor: palette.surface, borderColor: palette.border },
                    ]}
                  >
                    <Text style={[styles.meta, { color: palette.inkMuted }]}>
                      {formatDateOnlyHuman(mem.memoryDate)} · Added by {mem.creatorName}
                    </Text>
                    <Text style={[styles.cardTitle, { color: palette.ink }]}>{mem.title}</Text>
                    {mem.caption && (
                      <Text style={[styles.body, { color: palette.inkMuted }]}>{mem.caption}</Text>
                    )}
                    {mem.media.length > 0 && (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.photoRow}>
                        {mem.media.map((med) => {
                          const url = signedUrls[med.thumbnailPath ?? med.storagePath];
                          return url ? (
                            <Image key={med.id} source={{ uri: url }} style={styles.photoThumb} />
                          ) : (
                            <View
                              key={med.id}
                              style={[styles.photoThumb, { backgroundColor: palette.surfaceMuted }]}
                            />
                          );
                        })}
                      </ScrollView>
                    )}
                    <View style={styles.cardFooter}>
                      <View style={styles.reactionRow}>
                        {MEMORY_REACTION_SYMBOLS.map((sym) => {
                          const count = mem.reactions.filter((r) => r.symbol === sym).length;
                          return (
                            <Pressable
                              key={sym}
                              accessibilityRole="button"
                              accessibilityLabel={`React with ${sym}`}
                              onPress={() => void toggleMemoryReaction(mem.id, sym).then(loadAll)}
                              style={[
                                styles.reactionBtn,
                                {
                                  backgroundColor:
                                    count > 0 ? palette.blushSoft : palette.surfaceMuted,
                                },
                              ]}
                            >
                              <Text style={{ fontSize: 13 }}>
                                {sym} {count > 0 ? count : ''}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Move ${mem.title} to trash`}
                        onPress={() => void softDeleteMemory(mem.id).then(loadAll)}
                        style={styles.iconBtn}
                      >
                        <Trash2 size={16} color={palette.inkMuted} />
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            ))
          )
        ) : section === 'albums' ? (
          <View style={styles.groupBlock}>
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.cardTitle, { color: palette.ink }]}>Create a shared album</Text>
              <TextInput
                value={newAlbumTitle}
                onChangeText={setNewAlbumTitle}
                placeholder="e.g. Weekend Coffee Walks"
                placeholderTextColor={palette.inkMuted}
                style={[styles.input, { color: palette.ink, borderColor: palette.border }]}
              />
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleCreateAlbum()}
                style={[styles.primaryBtn, { backgroundColor: palette.accent, alignSelf: 'flex-start' }]}
              >
                <FolderHeart size={15} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>Create album</Text>
              </Pressable>
            </View>
            {albums.map((album) => (
              <View
                key={album.id}
                style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <View style={styles.queueRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.cardTitle, { color: palette.ink }]}>{album.title}</Text>
                    <Text style={[styles.meta, { color: palette.inkMuted }]}>
                      {album.itemCount} linked items · Deleting album keeps original photos safe
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete album ${album.title}`}
                    onPress={() => void deleteSharedAlbumSafely(album.id).then(loadAll)}
                    style={styles.iconBtn}
                  >
                    <Trash2 size={16} color={palette.inkMuted} />
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        ) : section === 'dates' ? (
          <View style={styles.groupBlock}>
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.cardTitle, { color: palette.ink }]}>Add important date</Text>
              <TextInput
                value={newDateTitle}
                onChangeText={setNewDateTitle}
                placeholder="Milestone title"
                placeholderTextColor={palette.inkMuted}
                style={[styles.input, { color: palette.ink, borderColor: palette.border }]}
              />
              <TextInput
                value={newDateValue}
                onChangeText={setNewDateValue}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={palette.inkMuted}
                style={[styles.input, { color: palette.ink, borderColor: palette.border }]}
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 4 }}>
                {IMPORTANT_DATE_CATEGORIES.map((cat) => (
                  <Pressable
                    key={cat.id}
                    onPress={() => setNewDateCategory(cat.id)}
                    style={[
                      styles.secondaryBtn,
                      {
                        marginRight: 8,
                        borderColor: newDateCategory === cat.id ? palette.accent : palette.border,
                        backgroundColor:
                          newDateCategory === cat.id ? palette.lavenderSoft : palette.surface,
                      },
                    ]}
                  >
                    <Text style={[styles.secondaryBtnText, { color: palette.ink }]}>
                      {cat.label}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleCreateImportantDate()}
                style={[styles.primaryBtn, { backgroundColor: palette.accent, alignSelf: 'flex-start' }]}
              >
                <CalendarHeart size={15} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>Save date</Text>
              </Pressable>
            </View>
            {dates.map((item) => (
              <View
                key={item.id}
                style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Text style={[styles.meta, { color: palette.inkMuted }]}>
                  {formatDateOnlyHuman(item.eventDate)} · {item.category.replace('_', ' ')}
                </Text>
                <Text style={[styles.cardTitle, { color: palette.ink }]}>{item.title}</Text>
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.groupBlock}>
            <View style={[styles.trashInfoBanner, { backgroundColor: palette.peachSoft }]}>
              <Text style={[styles.meta, { color: palette.ink, marginTop: 0 }]}>
                Items stay in trash for 30 days (server UTC clock) before scheduled cleanup.
              </Text>
            </View>
            {trashItems.length === 0 ? (
              <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Text style={[styles.cardTitle, { color: palette.ink }]}>Trash is empty</Text>
                <Text style={[styles.body, { color: palette.inkMuted }]}>
                  Deleted memories and photos appear here for 30 days so either person can restore
                  them.
                </Text>
              </View>
            ) : (
              trashItems.map((item) => {
                const retention = computeTrashRetentionStatus({
                  deletedAtIso: item.deletedAt,
                  purgeAfterIso: item.purgeAfter,
                  serverNowIso,
                });
                return (
                  <View
                    key={`${item.itemKind}-${item.id}`}
                    style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <Text style={[styles.meta, { color: palette.inkMuted }]}>
                      Deleted by {item.deletedByName} · {retention.label}
                    </Text>
                    <Text style={[styles.cardTitle, { color: palette.ink }]}>{item.title}</Text>
                    {!retention.isExpired && (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          void (item.itemKind === 'memory'
                            ? restoreMemoryFromTrash(item.id)
                            : restoreMediaFromTrash(item.id)
                          ).then(loadAll)
                        }
                        style={[styles.secondaryBtn, { borderColor: palette.border, alignSelf: 'flex-start' }]}
                      >
                        <RotateCcw size={14} color={palette.ink} />
                        <Text style={[styles.secondaryBtnText, { color: palette.ink }]}>
                          Restore
                        </Text>
                      </Pressable>
                    )}
                  </View>
                );
              })
            )}
          </View>
        )}
      </ScrollView>

      <Modal visible={composerOpen} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={[styles.root, { backgroundColor: palette.bg }]}>
          <View style={[styles.header, { borderBottomColor: palette.border }]}>
            <Text style={[styles.heading, { color: palette.ink }]}>New shared memory</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close composer"
              onPress={() => setComposerOpen(false)}
              style={styles.iconBtn}
            >
              <X size={20} color={palette.ink} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.scrollContent}>
            <TextInput
              value={memoryTitle}
              onChangeText={setMemoryTitle}
              placeholder="Title (required)"
              placeholderTextColor={palette.inkMuted}
              style={[styles.input, { color: palette.ink, borderColor: palette.border }]}
            />
            <TextInput
              value={memoryDate}
              onChangeText={setMemoryDate}
              placeholder="Date (YYYY-MM-DD)"
              placeholderTextColor={palette.inkMuted}
              style={[styles.input, { color: palette.ink, borderColor: palette.border }]}
            />
            <TextInput
              value={memoryCaption}
              onChangeText={setMemoryCaption}
              placeholder="Short caption"
              placeholderTextColor={palette.inkMuted}
              multiline
              style={[styles.input, { color: palette.ink, borderColor: palette.border, minHeight: 72 }]}
            />
            <TextInput
              value={memoryNote}
              onChangeText={setMemoryNote}
              placeholder="Personal note for your partner"
              placeholderTextColor={palette.inkMuted}
              multiline
              style={[styles.input, { color: palette.ink, borderColor: palette.border, minHeight: 72 }]}
            />

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handlePickAndUploadPhoto('library')}
                style={[styles.secondaryBtn, { borderColor: palette.border, flex: 1 }]}
              >
                <ImagePlus size={16} color={palette.ink} />
                <Text style={[styles.secondaryBtnText, { color: palette.ink }]}>Photo library</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handlePickAndUploadPhoto('camera')}
                style={[styles.secondaryBtn, { borderColor: palette.border, flex: 1 }]}
              >
                <Camera size={16} color={palette.ink} />
                <Text style={[styles.secondaryBtnText, { color: palette.ink }]}>Camera</Text>
              </Pressable>
            </View>

            <Text style={[styles.meta, { color: palette.inkMuted }]}>
              {attachedMediaIds.length} compressed photo(s) uploaded to private bucket
            </Text>

            <Pressable
              accessibilityRole="button"
              disabled={savingMemory}
              onPress={() => void handleSaveMemory()}
              style={[styles.primaryBtn, { backgroundColor: palette.accent, justifyContent: 'center' }]}
            >
              <Text style={styles.primaryBtnText}>
                {savingMemory ? 'Saving...' : 'Save shared memory'}
              </Text>
            </Pressable>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  heading: { fontSize: 24, fontWeight: '800', letterSpacing: -0.3 },
  meta: { fontSize: 12, marginTop: 2 },
  body: { fontSize: 14, lineHeight: 20 },
  segmentRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    padding: 4,
    borderRadius: 999,
    borderWidth: 1,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentText: { fontSize: 12, fontWeight: '700' },
  scrollContent: { padding: 16, gap: 14 },
  emptyWrap: { flex: 1, justifyContent: 'center', padding: 24, gap: 10 },
  centerState: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  groupBlock: { gap: 12 },
  groupHeader: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginTop: 4 },
  trashInfoBanner: { borderRadius: 18, padding: 12 },
  card: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 18,
    gap: 8,
  },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  photoRow: { marginVertical: 4 },
  photoThumb: { width: 124, height: 124, borderRadius: 18, marginRight: 8 },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  reactionRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  reactionBtn: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 999,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700' },
  iconBtn: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  banner: {
    marginHorizontal: 16,
    marginTop: 10,
    borderRadius: 18,
    padding: 12,
    gap: 8,
  },
  bannerText: { fontSize: 13 },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  input: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
});

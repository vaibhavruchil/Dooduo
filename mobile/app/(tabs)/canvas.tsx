import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams } from 'expo-router';
import { FolderOpen, Lock, Plus, Trash2, Users, X } from 'lucide-react-native';
import type { CanvasVisibility } from '../../../src/shared/types/database';
import { DOODUO_THEMES } from '../../../src/shared/theme/tokens';
import {
  DOODUO_INK_SWATCHES,
  DRAWING_TOOL_PRESETS,
  type CanvasBackgroundId,
  type DrawingDocumentV1,
  type DrawingStroke,
  type DrawingTool,
} from '../../../src/shared/drawing/types';
import {
  applyAuthorRedo,
  applyAuthorUndo,
  assertCanSendCanvas,
  createEmptyDrawingDocument,
  describeDraftSyncStatus,
  serializeDrawingDocument,
} from '../../../src/shared/drawing/drawingEngine';
import { useMobileAuth } from '../../src/providers/AuthProvider';
import { mobileSupabase } from '../../src/lib/supabase';
import {
  SkiaDoodleCanvas,
  type SkiaDoodleCanvasHandle,
} from '../../src/components/SkiaDoodleCanvas';
import { StudioToolbar } from '../../src/components/StudioToolbar';
import {
  deleteLocalDraft,
  enqueueOfflineSyncOperation,
  getLocalDraft,
  initDraftDatabase,
  listLocalDrafts,
  saveLocalDraft,
  updateDraftSyncStatus,
  type LocalDraftSummary,
} from '../../src/storage/draftSqliteStore';

export default function NativeDoodleStudioScreen() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const theme = DOODUO_THEMES[scheme];
  const { session, connectionState } = useMobileAuth();
  const params = useLocalSearchParams<{ replyToDoodleId?: string; replyToSender?: string }>();
  const replyToDoodleId =
    typeof params.replyToDoodleId === 'string' && params.replyToDoodleId.length > 0
      ? params.replyToDoodleId
      : null;

  const currentUserId = session?.user.id ?? 'local-offline-user';
  const currentUserName = connectionState?.profile?.display_name ?? 'You';
  const activeConnectionId =
    connectionState?.connection?.status === 'active' ? connectionState.connection.id : null;
  const hasPartner = Boolean(activeConnectionId && connectionState?.partner);

  const canvasRef = useRef<SkiaDoodleCanvasHandle>(null);

  const [visibility, setVisibility] = useState<CanvasVisibility>('shared');
  const [doc, setDoc] = useState<DrawingDocumentV1>(() =>
    createEmptyDrawingDocument({
      ownerId: currentUserId,
      visibility: 'shared',
      connectionId: activeConnectionId,
      background: 'cream',
    })
  );
  const [remoteSessionId, setRemoteSessionId] = useState<string | null>(null);

  const [activeTool, setActiveTool] = useState<DrawingTool>('pen');
  const [activeColor, setActiveColor] = useState<string>(DOODUO_INK_SWATCHES[0]!.hex);
  const [activeThickness, setActiveThickness] = useState<number>(
    DRAWING_TOOL_PRESETS.pen.defaultThickness
  );
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const [draftsOpen, setDraftsOpen] = useState(false);
  const [savedDrafts, setSavedDrafts] = useState<LocalDraftSummary[]>([]);

  const refreshDraftList = useCallback(async () => {
    try {
      await initDraftDatabase();
      const rows = await listLocalDrafts(currentUserId, visibility);
      setSavedDrafts(rows);
    } catch {
      // Keep studio usable even if local draft list cannot be queried yet
    }
  }, [currentUserId, visibility]);

  useEffect(() => {
    void refreshDraftList();
  }, [refreshDraftList]);

  const handleSwitchVisibility = (nextVis: CanvasVisibility) => {
    if (nextVis === visibility) return;
    void Haptics.selectionAsync();
    setVisibility(nextVis);
    setRemoteSessionId(null);
    setDoc(
      createEmptyDrawingDocument({
        ownerId: currentUserId,
        visibility: nextVis,
        connectionId: nextVis === 'shared' ? activeConnectionId : null,
        background: nextVis === 'private' ? 'cream' : 'white',
      })
    );
    setStatusNotice(
      nextVis === 'private'
        ? 'Private canvas: visible only to you. Drafts are never sent to your partner.'
        : 'Shared canvas: strokes are attributed per author. Tap Send when ready to deliver a doodle.'
    );
  };

  const handleSelectTool = (tool: DrawingTool) => {
    setActiveTool(tool);
    setActiveThickness(DRAWING_TOOL_PRESETS[tool].defaultThickness);
  };

  const activeOpacity = DRAWING_TOOL_PRESETS[activeTool].defaultOpacity;

  const persistDraftLocally = useCallback(
    async (nextDoc: DrawingDocumentV1, nextRemoteId: string | null = remoteSessionId) => {
      try {
        await saveLocalDraft(nextDoc, { remoteSessionId: nextRemoteId });
      } catch {
        setStatusNotice('Could not write local SQLite draft.');
      }
    },
    [remoteSessionId]
  );

  const handleCommitStroke = useCallback(
    async (stroke: DrawingStroke) => {
      const updatedDoc: DrawingDocumentV1 = {
        ...doc,
        strokes: [...doc.strokes, stroke],
        revision: doc.revision + 1,
        syncStatus: mobileSupabase && session ? 'queued_offline' : 'local_only',
        updatedAt: new Date().toISOString(),
      };
      setDoc(updatedDoc);
      await persistDraftLocally(updatedDoc);

      if (!mobileSupabase || !session) {
        await enqueueOfflineSyncOperation({
          clientOperationId: stroke.clientOperationId,
          draftId: updatedDoc.id,
          operationType: 'append_strokes',
          payload: { stroke },
        });
        return;
      }

      try {
        let sessionId = remoteSessionId;
        if (!sessionId) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data: created, error: createError } = await (mobileSupabase.from('canvas_sessions') as any)
            .insert({
              owner_id: currentUserId,
              connection_id: visibility === 'shared' ? activeConnectionId : null,
              visibility,
              title: updatedDoc.title,
              background_style: { type: 'preset', preset: updatedDoc.background },
              last_edited_by: currentUserId,
            })
            .select('id')
            .single();
          if (createError || !created) {
            throw new Error(createError?.message ?? 'Could not create remote canvas session.');
          }
          sessionId = (created as { id: string }).id;
          setRemoteSessionId(sessionId);
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error: rpcError } = await (mobileSupabase.rpc as any)('append_canvas_strokes', {
          p_canvas_session_id: sessionId,
          p_strokes: [stroke],
        });
        if (rpcError) throw new Error(rpcError.message);

        await updateDraftSyncStatus(updatedDoc.id, 'synced', sessionId);
        setDoc((prev) => (prev.id === updatedDoc.id ? { ...prev, syncStatus: 'synced' } : prev));
      } catch {
        await enqueueOfflineSyncOperation({
          clientOperationId: stroke.clientOperationId,
          draftId: updatedDoc.id,
          operationType: 'append_strokes',
          payload: { stroke },
        });
        await updateDraftSyncStatus(updatedDoc.id, 'queued_offline', remoteSessionId);
        setDoc((prev) =>
          prev.id === updatedDoc.id ? { ...prev, syncStatus: 'queued_offline' } : prev
        );
      }
    },
    [activeConnectionId, currentUserId, doc, persistDraftLocally, remoteSessionId, session, visibility]
  );

  const canUndo = useMemo(
    () => doc.strokes.some((s) => s.userId === currentUserId && !s.isUndone),
    [doc.strokes, currentUserId]
  );

  const canRedo = useMemo(
    () => doc.strokes.some((s) => s.userId === currentUserId && s.isUndone),
    [doc.strokes, currentUserId]
  );

  const handleUndo = async () => {
    const { strokes, toggledStrokeId } = applyAuthorUndo(doc.strokes, currentUserId);
    if (!toggledStrokeId) return;
    const nextDoc: DrawingDocumentV1 = {
      ...doc,
      strokes,
      revision: doc.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    setDoc(nextDoc);
    await persistDraftLocally(nextDoc);

    if (mobileSupabase && session && remoteSessionId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (mobileSupabase.rpc as any)('set_stroke_undone', {
        p_canvas_session_id: remoteSessionId,
        p_client_operation_id: toggledStrokeId,
        p_is_undone: true,
      });
    }
  };

  const handleRedo = async () => {
    const { strokes, toggledStrokeId } = applyAuthorRedo(doc.strokes, currentUserId);
    if (!toggledStrokeId) return;
    const nextDoc: DrawingDocumentV1 = {
      ...doc,
      strokes,
      revision: doc.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    setDoc(nextDoc);
    await persistDraftLocally(nextDoc);

    if (mobileSupabase && session && remoteSessionId) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (mobileSupabase.rpc as any)('set_stroke_undone', {
        p_canvas_session_id: remoteSessionId,
        p_client_operation_id: toggledStrokeId,
        p_is_undone: false,
      });
    }
  };

  const handleClear = () => {
    Alert.alert('Clear canvas?', 'This removes your strokes from the current draft.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          const remaining =
            visibility === 'shared'
              ? doc.strokes.filter((s) => s.userId !== currentUserId)
              : [];
          const nextDoc: DrawingDocumentV1 = {
            ...doc,
            strokes: remaining,
            revision: doc.revision + 1,
            updatedAt: new Date().toISOString(),
          };
          setDoc(nextDoc);
          await persistDraftLocally(nextDoc);
        },
      },
    ]);
  };

  const handleSaveDraft = async () => {
    setIsBusy(true);
    try {
      const previewUri = await canvasRef.current?.exportPreviewFile(doc.id, 'png');
      const updated: DrawingDocumentV1 = {
        ...doc,
        updatedAt: new Date().toISOString(),
      };
      await saveLocalDraft(updated, {
        previewUri: previewUri ?? null,
        remoteSessionId,
      });
      await refreshDraftList();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setStatusNotice(describeDraftSyncStatus(updated.syncStatus).label);
    } finally {
      setIsBusy(false);
    }
  };

  const sendCheck = assertCanSendCanvas(visibility, hasPartner);

  const handleSendDoodle = async () => {
    if (!sendCheck.allowed) {
      setStatusNotice(sendCheck.reason ?? 'Cannot send this canvas.');
      return;
    }
    if (doc.strokes.filter((s) => !s.isUndone).length === 0) {
      setStatusNotice('Draw at least one stroke before sending.');
      return;
    }
    if (!mobileSupabase || !session || !remoteSessionId) {
      await enqueueOfflineSyncOperation({
        clientOperationId: Crypto.randomUUID(),
        draftId: doc.id,
        operationType: 'save_doodle',
        payload: { document: serializeDrawingDocument(doc), sendToPartner: true },
      });
      await updateDraftSyncStatus(doc.id, 'queued_offline', remoteSessionId);
      setDoc((prev) => ({ ...prev, syncStatus: 'queued_offline' }));
      setStatusNotice('Queued offline on device — not delivered to partner yet.');
      return;
    }

    setIsBusy(true);
    try {
      const serialized = serializeDrawingDocument(doc);
      const clientOperationId = Crypto.randomUUID();

      // 1) Atomic Phase 4 delivery RPC (validates active partner & rejects private doodles)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (mobileSupabase.rpc as any)('send_shared_doodle', {
        p_canvas_session_id: remoteSessionId,
        p_client_operation_id: clientOperationId,
        p_vector_payload: JSON.parse(serialized),
        p_caption: null,
        p_reply_to_doodle_id: replyToDoodleId,
        p_preview_storage_path: null,
      });

      if (error || !data) {
        await enqueueOfflineSyncOperation({
          clientOperationId,
          draftId: doc.id,
          operationType: 'save_doodle',
          payload: { document: serialized, sendToPartner: true, replyToDoodleId },
        });
        await updateDraftSyncStatus(doc.id, 'sync_error', remoteSessionId);
        setDoc((prev) => ({ ...prev, syncStatus: 'sync_error' }));
        setStatusNotice(`Delivery failed (draft preserved safely): ${error?.message ?? 'Unknown error'}`);
        return;
      }

      const deliveryId = (data as { delivery?: { id?: string } }).delivery?.id;
      let pushNote = '';
      if (deliveryId) {
        // 2) Trigger secure Edge Function for FCM / APNs push notification
        const { error: fnError } = await mobileSupabase.functions.invoke('send-doodle-push', {
          body: { delivery_id: deliveryId },
        });
        if (fnError) {
          pushNote = ' (push notification pending provider setup)';
        }
      }

      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setStatusNotice(`Delivered to your partner’s inbox${pushNote}.`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleOpenDraft = async (draftId: string) => {
    const loaded = await getLocalDraft(draftId);
    if (!loaded) return;
    setDoc(loaded.document);
    setVisibility(loaded.document.visibility);
    setRemoteSessionId(loaded.remoteSessionId);
    setDraftsOpen(false);
    setStatusNotice(`Reopened "${loaded.document.title}"`);
  };

  const handleDeleteDraft = async (draftId: string) => {
    await deleteLocalDraft(draftId);
    await refreshDraftList();
  };

  const syncSummary = describeDraftSyncStatus(doc.syncStatus);
  const nextOrder =
    doc.strokes.length > 0 ? Math.max(...doc.strokes.map((s) => s.order)) + 1 : 1;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]}>
      {/* Compact studio header */}
      <View style={styles.header}>
        <View
          style={[
            styles.modeSwitch,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: visibility === 'shared' }}
            onPress={() => handleSwitchVisibility('shared')}
            style={[
              styles.modeButton,
              visibility === 'shared' && { backgroundColor: theme.ink },
            ]}
          >
            <Users
              size={14}
              color={visibility === 'shared' ? theme.surface : theme.inkMuted}
            />
            <Text
              style={[
                styles.modeLabel,
                { color: visibility === 'shared' ? theme.surface : theme.inkMuted },
              ]}
            >
              Shared
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: visibility === 'private' }}
            onPress={() => handleSwitchVisibility('private')}
            style={[
              styles.modeButton,
              visibility === 'private' && { backgroundColor: theme.ink },
            ]}
          >
            <Lock
              size={14}
              color={visibility === 'private' ? theme.surface : theme.inkMuted}
            />
            <Text
              style={[
                styles.modeLabel,
                { color: visibility === 'private' ? theme.surface : theme.inkMuted },
              ]}
            >
              Private
            </Text>
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open saved drafts"
          onPress={() => {
            void refreshDraftList();
            setDraftsOpen(true);
          }}
          style={[
            styles.draftsBtn,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <FolderOpen size={16} color={theme.ink} />
          <Text style={[styles.draftsBtnText, { color: theme.ink }]}>
            Drafts ({savedDrafts.length})
          </Text>
        </Pressable>
      </View>

      {/* Honest sync & privacy line */}
      <Text style={[styles.statusLine, { color: theme.inkMuted }]} numberOfLines={1}>
        {statusNotice ?? syncSummary.label}
      </Text>

      {/* Spacious main Skia canvas — receives majority of screen height */}
      <View style={[styles.canvasFrame, { borderColor: theme.border }]}>
        <SkiaDoodleCanvas
          ref={canvasRef}
          doodleId={doc.id}
          userId={currentUserId}
          authorName={currentUserName}
          strokes={doc.strokes}
          background={doc.background}
          activeTool={activeTool}
          activeColor={activeColor}
          activeThickness={activeThickness}
          activeOpacity={activeOpacity}
          nextStrokeOrder={nextOrder}
          onCommitStroke={handleCommitStroke}
        />
      </View>

      {/* Compact Studio Toolbar */}
      <StudioToolbar
        activeTool={activeTool}
        activeColor={activeColor}
        activeThickness={activeThickness}
        activeBackground={doc.background}
        canUndo={canUndo}
        canRedo={canRedo}
        canSend={sendCheck.allowed}
        sendDisabledReason={sendCheck.reason}
        isBusy={isBusy}
        onSelectTool={handleSelectTool}
        onSelectColor={setActiveColor}
        onChangeThickness={setActiveThickness}
        onSelectBackground={(bg: CanvasBackgroundId) =>
          setDoc((prev) => ({ ...prev, background: bg, updatedAt: new Date().toISOString() }))
        }
        onUndo={handleUndo}
        onRedo={handleRedo}
        onClear={handleClear}
        onSaveDraft={handleSaveDraft}
        onSend={handleSendDoodle}
      />

      {/* Local SQLite Drafts Drawer Modal */}
      <Modal visible={draftsOpen} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={[styles.modalSafe, { backgroundColor: theme.bg }]}>
          <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
            <Text style={[styles.modalTitle, { color: theme.ink }]}>
              {visibility === 'private' ? 'Private Drafts' : 'Shared Drafts'}
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="New draft"
                onPress={() => {
                  setRemoteSessionId(null);
                  setDoc(
                    createEmptyDrawingDocument({
                      ownerId: currentUserId,
                      visibility,
                      connectionId: visibility === 'shared' ? activeConnectionId : null,
                    })
                  );
                  setDraftsOpen(false);
                }}
                style={[styles.modalIconBtn, { backgroundColor: theme.surfaceMuted }]}
              >
                <Plus size={18} color={theme.ink} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close drafts"
                onPress={() => setDraftsOpen(false)}
                style={[styles.modalIconBtn, { backgroundColor: theme.surfaceMuted }]}
              >
                <X size={18} color={theme.ink} />
              </Pressable>
            </View>
          </View>

          <ScrollView contentContainerStyle={styles.draftList}>
            {savedDrafts.length === 0 ? (
              <Text style={[styles.emptyDrafts, { color: theme.inkMuted }]}>
                No local drafts saved yet. Tap Save in the studio to store a structured draft in SQLite.
              </Text>
            ) : (
              savedDrafts.map((item) => (
                <View
                  key={item.id}
                  style={[
                    styles.draftCard,
                    { backgroundColor: theme.surface, borderColor: theme.border },
                  ]}
                >
                  <Pressable
                    style={styles.draftCardMain}
                    onPress={() => void handleOpenDraft(item.id)}
                  >
                    <Text style={[styles.draftTitle, { color: theme.ink }]}>{item.title}</Text>
                    <Text style={[styles.draftMeta, { color: theme.inkMuted }]}>
                      {item.strokeCount} strokes · {describeDraftSyncStatus(item.syncStatus).label}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${item.title}`}
                    onPress={() => void handleDeleteDraft(item.id)}
                    style={[styles.deleteBtn, { backgroundColor: theme.surfaceMuted }]}
                  >
                    <Trash2 size={16} color={theme.inkMuted} />
                  </Pressable>
                </View>
              ))
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modeSwitch: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  modeButton: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modeLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  draftsBtn: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  draftsBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  statusLine: {
    fontSize: 11,
    paddingHorizontal: 4,
  },
  canvasFrame: {
    flex: 1,
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
  },
  modalSafe: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalActions: {
    flexDirection: 'row',
    gap: 8,
  },
  modalIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  draftList: {
    padding: 16,
    gap: 10,
  },
  emptyDrafts: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 40,
  },
  draftCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  draftCardMain: {
    flex: 1,
    gap: 3,
  },
  draftTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  draftMeta: {
    fontSize: 12,
  },
  deleteBtn: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

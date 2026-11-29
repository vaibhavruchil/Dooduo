import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Eraser,
  FolderOpen,
  Grid2x2,
  Highlighter,
  Image as ImageIcon,
  Info,
  Lock,
  PenTool,
  Pencil,
  Plus,
  Redo2,
  Save,
  Send,
  Trash2,
  Undo2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { CanvasVisibility } from '../../shared/types/database';
import {
  CANVAS_BACKGROUNDS,
  DOODUO_INK_SWATCHES,
  DRAWING_TOOL_PRESETS,
  type CanvasBackgroundId,
  type DrawingDocumentV1,
  type DrawingStroke,
  type DrawingTool,
  type StrokePoint,
} from '../../shared/drawing/types';
import {
  applyAuthorRedo,
  applyAuthorUndo,
  assertCanSendCanvas,
  createEmptyDrawingDocument,
  describeDraftSyncStatus,
  deserializeDrawingDocument,
  generateUuid,
  mergeSharedCanvasStrokes,
  roundCoord,
  serializeDrawingDocument,
  simplifyStrokePoints,
} from '../../shared/drawing/drawingEngine';
import { sendSharedDoodleViaBackend } from '../../shared/delivery/deliveryService';

const LOCAL_DRAFTS_STORAGE_KEY = 'dooduo_phase3_prototype_drafts_v1';
const LOCAL_USER_ID = '00000000-0000-4000-8000-000000000001';
const LOCAL_PARTNER_ID = '00000000-0000-4000-8000-000000000002';

interface StoredDraftEntry {
  id: string;
  title: string;
  visibility: CanvasVisibility;
  background: CanvasBackgroundId;
  strokeCount: number;
  updatedAt: string;
  payload: string;
}

function loadLocalDrafts(): StoredDraftEntry[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_DRAFTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StoredDraftEntry[]) : [];
  } catch {
    return [];
  }
}

function writeLocalDrafts(entries: StoredDraftEntry[]): void {
  try {
    window.localStorage.setItem(LOCAL_DRAFTS_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota issues in preview sandbox
  }
}

function drawStrokeOnContext(
  ctx: CanvasRenderingContext2D,
  stroke: {
    tool: DrawingTool;
    color: string;
    thickness: number;
    opacity: number;
    points: readonly StrokePoint[];
  },
  width: number,
  height: number
) {
  if (stroke.points.length === 0) return;

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = stroke.tool === 'marker' ? 'square' : 'round';

  // Scale thickness proportionally to canvas CSS width (baseline 360px)
  const scale = Math.max(0.75, width / 360);
  const avgPressure =
    stroke.points.reduce((acc, p) => acc + (p.pressure ?? 0.5), 0) / stroke.points.length;
  const pressureMultiplier =
    stroke.tool === 'eraser' ? 1 : 0.78 + Math.min(1, Math.max(0, avgPressure)) * 0.44;
  ctx.lineWidth = Math.max(1, stroke.thickness * scale * pressureMultiplier);

  if (stroke.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.globalAlpha = 1;
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = stroke.color;
    ctx.globalAlpha = stroke.opacity;
    if (stroke.tool === 'pencil') {
      ctx.shadowColor = stroke.color;
      ctx.shadowBlur = 1.2;
    }
  }

  ctx.beginPath();
  const p0 = stroke.points[0]!;
  const x0 = p0.x * width;
  const y0 = p0.y * height;
  ctx.moveTo(x0, y0);

  if (stroke.points.length === 1) {
    ctx.lineTo(x0 + 0.25, y0 + 0.25);
  } else {
    for (let i = 1; i < stroke.points.length - 1; i++) {
      const curr = stroke.points[i]!;
      const next = stroke.points[i + 1]!;
      const cx = curr.x * width;
      const cy = curr.y * height;
      const mx = ((curr.x + next.x) / 2) * width;
      const my = ((curr.y + next.y) / 2) * height;
      ctx.quadraticCurveTo(cx, cy, mx, my);
    }
    const last = stroke.points[stroke.points.length - 1]!;
    ctx.lineTo(last.x * width, last.y * height);
  }

  ctx.stroke();
  ctx.restore();
}

function renderPaperBackground(
  ctx: CanvasRenderingContext2D,
  backgroundId: CanvasBackgroundId,
  width: number,
  height: number
) {
  const preset = CANVAS_BACKGROUNDS.find((b) => b.id === backgroundId) ?? CANVAS_BACKGROUNDS[1]!;
  ctx.fillStyle = preset.fillHex;
  ctx.fillRect(0, 0, width, height);

  if (preset.id === 'grid' && preset.gridHex) {
    const step = 26;
    ctx.strokeStyle = preset.gridHex;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
    }
    for (let y = step; y < height; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();
  }
}

const TOOL_BUTTONS: Array<{
  id: DrawingTool;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'pen', label: 'Pen', Icon: PenTool },
  { id: 'pencil', label: 'Pencil', Icon: Pencil },
  { id: 'marker', label: 'Marker', Icon: Highlighter },
  { id: 'eraser', label: 'Eraser', Icon: Eraser },
];

interface DoodleStudioPrototypeProps {
  replyTo?: { doodleId: string; senderName: string } | null;
  onClearReply?: () => void;
}

export function DoodleStudioPrototype({
  replyTo = null,
  onClearReply,
}: DoodleStudioPrototypeProps = {}) {
  const [visibility, setVisibility] = useState<CanvasVisibility>('shared');
  const [doc, setDoc] = useState<DrawingDocumentV1>(() =>
    createEmptyDrawingDocument({
      ownerId: LOCAL_USER_ID,
      visibility: 'shared',
      connectionId: null,
      title: 'Shared Sketch',
      background: 'cream',
    })
  );

  const [activeTool, setActiveTool] = useState<DrawingTool>('pen');
  const [activeColor, setActiveColor] = useState<string>(DOODUO_INK_SWATCHES[0]!.hex);
  const [activeThickness, setActiveThickness] = useState<number>(
    DRAWING_TOOL_PRESETS.pen.defaultThickness
  );
  const [openDrawer, setOpenDrawer] = useState<'none' | 'drafts' | 'export' | 'backgrounds'>('none');
  const [confirmClear, setConfirmClear] = useState(false);

  const [savedDrafts, setSavedDrafts] = useState<StoredDraftEntry[]>(() => loadLocalDrafts());
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: 'info' | 'error' | 'success';
    message: string;
  } | null>(null);
  const [sending, setSending] = useState(false);

  // Dual-layer refs prevent full React tree rerenders on every pointermove event
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const livePointsRef = useRef<StrokePoint[]>([]);

  // Keep latest tool/doc values in refs for zero-rerender pointer handlers
  const toolConfigRef = useRef({
    tool: activeTool,
    color: activeColor,
    thickness: activeThickness,
    opacity: DRAWING_TOOL_PRESETS[activeTool].defaultOpacity,
  });
  toolConfigRef.current = {
    tool: activeTool,
    color: activeColor,
    thickness: activeThickness,
    opacity: DRAWING_TOOL_PRESETS[activeTool].defaultOpacity,
  };

  const docRef = useRef(doc);
  docRef.current = doc;

  const paintCommittedCanvas = useCallback(() => {
    const canvas = committedCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width));
    const cssHeight = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== cssWidth * dpr || canvas.height !== cssHeight * dpr) {
      canvas.width = cssWidth * dpr;
      canvas.height = cssHeight * dpr;
    }

    const live = liveCanvasRef.current;
    if (live && (live.width !== cssWidth * dpr || live.height !== cssHeight * dpr)) {
      live.width = cssWidth * dpr;
      live.height = cssHeight * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderPaperBackground(ctx, doc.background, cssWidth, cssHeight);

    // Composite strokes onto an isolated offscreen canvas so Eraser clears ink without erasing paper/grid
    const inkLayer = document.createElement('canvas');
    inkLayer.width = cssWidth * dpr;
    inkLayer.height = cssHeight * dpr;
    const inkCtx = inkLayer.getContext('2d');
    if (inkCtx) {
      inkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const stroke of doc.strokes) {
        if (stroke.isUndone) continue;
        drawStrokeOnContext(inkCtx, stroke, cssWidth, cssHeight);
      }
      ctx.drawImage(inkLayer, 0, 0, cssWidth, cssHeight);
    }

    ctx.restore();
  }, [doc.background, doc.strokes]);

  useEffect(() => {
    paintCommittedCanvas();
  }, [paintCommittedCanvas]);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      paintCommittedCanvas();
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [paintCommittedCanvas]);

  const paintLiveStroke = () => {
    const live = liveCanvasRef.current;
    if (!live) return;
    const rect = live.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width));
    const cssHeight = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ctx = live.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const pts = livePointsRef.current;
    if (pts.length === 0) return;

    const cfg = toolConfigRef.current;
    if (cfg.tool === 'eraser') {
      // Show a soft visible eraser trail on the overlay until pointerup commits destination-out
      drawStrokeOnContext(
        ctx,
        {
          tool: 'pen',
          color: '#DF7B97',
          thickness: cfg.thickness,
          opacity: 0.35,
          points: pts,
        },
        cssWidth,
        cssHeight
      );
    } else {
      drawStrokeOnContext(
        ctx,
        {
          tool: cfg.tool,
          color: cfg.color,
          thickness: cfg.thickness,
          opacity: cfg.opacity,
          points: pts,
        },
        cssWidth,
        cssHeight
      );
    }
  };

  const pointFromEvent = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint | null => {
    const canvas = liveCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = roundCoord((e.clientX - rect.left) / rect.width);
    const y = roundCoord((e.clientY - rect.top) / rect.height);
    const pressure =
      typeof e.pressure === 'number' && e.pressure > 0 && e.pressure <= 1
        ? roundCoord(e.pressure)
        : undefined;
    return pressure !== undefined ? { x, y, pressure } : { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = pointFromEvent(e);
    if (!pt) return;
    isDrawingRef.current = true;
    livePointsRef.current = [pt];
    paintLiveStroke();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    e.preventDefault();
    const pt = pointFromEvent(e);
    if (!pt) return;
    const list = livePointsRef.current;
    const prev = list[list.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.0025) return;
    list.push(pt);
    paintLiveStroke();
  };

  const commitActiveStroke = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    const rawPoints = livePointsRef.current;
    livePointsRef.current = [];

    const live = liveCanvasRef.current;
    if (live) {
      const ctx = live.getContext('2d');
      ctx?.clearRect(0, 0, live.width, live.height);
    }

    if (rawPoints.length === 0) return;
    const cfg = toolConfigRef.current;
    const currentDoc = docRef.current;
    const nextOrder =
      currentDoc.strokes.length > 0
        ? Math.max(...currentDoc.strokes.map((s) => s.order)) + 1
        : 1;

    const stroke: DrawingStroke = {
      id: generateUuid(),
      clientOperationId: generateUuid(),
      userId: LOCAL_USER_ID,
      authorName: 'You',
      doodleId: currentDoc.id,
      tool: cfg.tool,
      color: cfg.tool === 'eraser' ? '#FFFFFF' : cfg.color,
      thickness: cfg.thickness,
      opacity: cfg.opacity,
      points: simplifyStrokePoints(rawPoints),
      createdAt: new Date().toISOString(),
      order: nextOrder,
      isUndone: false,
    };

    setDoc((prev) => ({
      ...prev,
      strokes: [...prev.strokes, stroke],
      revision: prev.revision + 1,
      syncStatus: 'local_only',
      updatedAt: new Date().toISOString(),
    }));
    setConfirmClear(false);
  };

  const handleSelectTool = (tool: DrawingTool) => {
    setActiveTool(tool);
    setActiveThickness(DRAWING_TOOL_PRESETS[tool].defaultThickness);
  };

  const handleSwitchVisibility = (nextVis: CanvasVisibility) => {
    if (nextVis === visibility) return;
    setVisibility(nextVis);
    setConfirmClear(false);
    setPreviewDataUrl(null);
    setDoc(
      createEmptyDrawingDocument({
        ownerId: LOCAL_USER_ID,
        visibility: nextVis,
        connectionId: null,
        title: nextVis === 'shared' ? 'Shared Sketch' : 'Private Draft',
        background: nextVis === 'private' ? 'cream' : 'white',
      })
    );
    setFeedback({
      tone: 'info',
      message:
        nextVis === 'private'
          ? 'Private Canvas active: isolated to creator only. Send is disabled so private drafts are never delivered.'
          : 'Shared Canvas active: edits remain collaborative drafts until you explicitly tap Send.',
    });
  };

  const activeStrokes = useMemo(() => doc.strokes.filter((s) => !s.isUndone), [doc.strokes]);
  const myStrokeCount = useMemo(
    () => activeStrokes.filter((s) => s.userId === LOCAL_USER_ID).length,
    [activeStrokes]
  );
  const partnerStrokeCount = useMemo(
    () => activeStrokes.filter((s) => s.userId !== LOCAL_USER_ID).length,
    [activeStrokes]
  );

  const canUndo = useMemo(
    () => doc.strokes.some((s) => s.userId === LOCAL_USER_ID && !s.isUndone),
    [doc.strokes]
  );
  const canRedo = useMemo(
    () => doc.strokes.some((s) => s.userId === LOCAL_USER_ID && s.isUndone),
    [doc.strokes]
  );

  const handleUndo = () => {
    const { strokes, toggledStrokeId } = applyAuthorUndo(doc.strokes, LOCAL_USER_ID);
    if (!toggledStrokeId) return;
    setDoc((prev) => ({
      ...prev,
      strokes,
      revision: prev.revision + 1,
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleRedo = () => {
    const { strokes, toggledStrokeId } = applyAuthorRedo(doc.strokes, LOCAL_USER_ID);
    if (!toggledStrokeId) return;
    setDoc((prev) => ({
      ...prev,
      strokes,
      revision: prev.revision + 1,
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleClearCanvas = () => {
    const remaining =
      visibility === 'shared'
        ? doc.strokes.filter((s) => s.userId !== LOCAL_USER_ID)
        : [];
    setDoc((prev) => ({
      ...prev,
      strokes: remaining,
      revision: prev.revision + 1,
      updatedAt: new Date().toISOString(),
    }));
    setConfirmClear(false);
    setFeedback({
      tone: 'info',
      message:
        visibility === 'shared' && remaining.length > 0
          ? 'Cleared your strokes while preserving your partner’s shared strokes.'
          : 'Canvas cleared.',
    });
  };

  const handlePreviewPartnerStroke = () => {
    if (visibility !== 'shared') return;
    const nextOrder =
      doc.strokes.length > 0 ? Math.max(...doc.strokes.map((s) => s.order)) + 1 : 1;
    const partnerHeart: DrawingStroke = {
      id: generateUuid(),
      clientOperationId: generateUuid(),
      userId: LOCAL_PARTNER_ID,
      authorName: 'Partner (preview)',
      doodleId: doc.id,
      tool: 'pen',
      color: '#6A5ACD',
      thickness: 5,
      opacity: 1,
      points: simplifyStrokePoints([
        { x: 0.72, y: 0.28 },
        { x: 0.68, y: 0.2 },
        { x: 0.61, y: 0.24 },
        { x: 0.64, y: 0.34 },
        { x: 0.72, y: 0.42 },
        { x: 0.8, y: 0.34 },
        { x: 0.83, y: 0.24 },
        { x: 0.76, y: 0.2 },
        { x: 0.72, y: 0.28 },
      ]),
      createdAt: new Date().toISOString(),
      order: nextOrder,
      isUndone: false,
    };

    const merged = mergeSharedCanvasStrokes(doc.strokes, [partnerHeart]);
    setDoc((prev) => ({
      ...prev,
      strokes: merged,
      revision: prev.revision + 1,
      updatedAt: new Date().toISOString(),
    }));
    setFeedback({
      tone: 'info',
      message:
        'Merged a local partner test stroke via CRDT merge. Try Undo—your Undo will only undo your own strokes.',
    });
  };

  const handleSaveLocalDraft = () => {
    try {
      const updated: DrawingDocumentV1 = {
        ...doc,
        syncStatus: 'local_only',
        updatedAt: new Date().toISOString(),
      };
      const payload = serializeDrawingDocument(updated);
      const entry: StoredDraftEntry = {
        id: updated.id,
        title: updated.title,
        visibility: updated.visibility,
        background: updated.background,
        strokeCount: updated.strokes.filter((s) => !s.isUndone).length,
        updatedAt: updated.updatedAt,
        payload,
      };
      const next = [entry, ...savedDrafts.filter((d) => d.id !== entry.id)];
      writeLocalDrafts(next);
      setSavedDrafts(next);
      setDoc(updated);
      setFeedback({
        tone: 'success',
        message: `Draft saved locally (${entry.strokeCount} strokes, ${payload.length} bytes JSON). Not uploaded to cloud.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to serialize drawing draft.',
      });
    }
  };

  const handleReopenDraft = (entry: StoredDraftEntry) => {
    try {
      const restored = deserializeDrawingDocument(entry.payload);
      setVisibility(restored.visibility);
      setDoc(restored);
      setOpenDrawer('none');
      setFeedback({
        tone: 'info',
        message: `Reopened "${restored.title}" (${restored.strokes.filter((s) => !s.isUndone).length} active strokes).`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Could not reconstruct saved draft.',
      });
    }
  };

  const handleDeleteDraft = (id: string) => {
    const next = savedDrafts.filter((d) => d.id !== id);
    writeLocalDrafts(next);
    setSavedDrafts(next);
  };

  const handleExportPreview = () => {
    const canvas = committedCanvasRef.current;
    if (!canvas) return;
    paintCommittedCanvas();
    const url = canvas.toDataURL('image/png');
    setPreviewDataUrl(url);
    setOpenDrawer('export');
  };

  const sendGuard = assertCanSendCanvas(visibility, true);

  const handleSend = async () => {
    if (!sendGuard.allowed) {
      setFeedback({
        tone: 'error',
        message: sendGuard.reason ?? 'Private drafts cannot be sent.',
      });
      return;
    }
    if (activeStrokes.length === 0) {
      setFeedback({
        tone: 'error',
        message: 'Draw at least one stroke before sending a doodle.',
      });
      return;
    }

    setSending(true);
    try {
      const res = await sendSharedDoodleViaBackend({
        canvasSessionId: doc.id,
        document: doc,
        clientOperationId: generateUuid(),
        caption: doc.title,
        replyToDoodleId: replyTo?.doodleId ?? null,
      });
      if (!res.ok) {
        setFeedback({
          tone: 'error',
          message: res.error ?? 'Could not reach Supabase to deliver doodle.',
        });
      } else {
        setFeedback({
          tone: 'success',
          message: res.data?.pushWarning
            ? `Delivered to partner inbox. ${res.data.pushWarning}`
            : 'Delivered to partner inbox and push dispatch triggered.',
        });
        onClearReply?.();
      }
    } finally {
      setSending(false);
    }
  };

  const toolPreset = DRAWING_TOOL_PRESETS[activeTool];
  const syncMeta = describeDraftSyncStatus(doc.syncStatus);
  const filteredDrafts = savedDrafts.filter((d) => d.visibility === visibility);

  return (
    <div className="space-y-3">
      {/* Honest prototype disclaimer banner */}
      <div className="flex items-start gap-2 rounded-2xl border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] px-3.5 py-2 text-[11px] leading-relaxed text-[var(--dooduo-ink-muted)]">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--dooduo-accent)]" aria-hidden="true" />
        <span>
          <strong className="font-bold text-[var(--dooduo-ink)]">Web Interaction Prototype:</strong>{' '}
          Native mobile drawing uses <code className="font-mono">@shopify/react-native-skia</code> +{' '}
          <code className="font-mono">expo-sqlite</code> in <code className="font-mono">/mobile/</code>.
        </span>
      </div>

      {replyTo && (
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-[var(--dooduo-blush-soft)] px-3.5 py-2 text-xs font-medium text-[var(--dooduo-blush-ink)]">
          <span>
            Replying to doodle from <strong>{replyTo.senderName}</strong>
          </span>
          {onClearReply && (
            <button
              type="button"
              aria-label="Cancel reply context"
              onClick={onClearReply}
              className="rounded-full p-1 hover:bg-black/5 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Mode Switcher + Drafts Trigger (Board 4 dark-plum active pill) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Canvas visibility mode"
          className="inline-grid grid-cols-2 gap-1 rounded-full bg-[var(--dooduo-surface)] p-1 border border-[var(--dooduo-border)] shadow-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={visibility === 'shared'}
            onClick={() => handleSwitchVisibility('shared')}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              visibility === 'shared'
                ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
            }`}
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Shared</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={visibility === 'private'}
            onClick={() => handleSwitchVisibility('private')}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              visibility === 'private'
                ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
            }`}
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Private</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {visibility === 'shared' && (
            <button
              type="button"
              onClick={handlePreviewPartnerStroke}
              title="Simulate a concurrent stroke from your partner to verify per-author undo"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[var(--dooduo-lavender-soft)] px-3 text-[11px] font-bold text-[var(--dooduo-lavender-ink)] hover:opacity-90 cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Partner stroke</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpenDrawer((d) => (d === 'drafts' ? 'none' : 'drafts'))}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] px-3 text-xs font-bold text-[var(--dooduo-ink)] hover:bg-[var(--dooduo-surface-muted)] cursor-pointer"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Drafts ({filteredDrafts.length})</span>
          </button>
        </div>
      </div>

      {/* Honest status + stroke attribution bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] font-medium text-[var(--dooduo-ink-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`h-2 w-2 rounded-full ${
              visibility === 'shared' ? 'bg-[#3FA36C]' : 'bg-[var(--dooduo-ink-muted)]'
            }`}
            aria-hidden="true"
          />
          {syncMeta.label}
        </span>
        <span className="font-mono tabular-nums">
          {visibility === 'shared'
            ? `You: ${myStrokeCount} · Partner: ${partnerStrokeCount}`
            : `Private strokes: ${myStrokeCount}`}
        </span>
      </div>

      {/* Main Spacious Drawing Canvas (Board 4 rounded-[28px] floating card) */}
      <div
        ref={canvasHostRef}
        className="relative aspect-[4/3] w-full overflow-hidden rounded-[28px] border border-[var(--dooduo-border)] bg-white shadow-sm"
      >
        <canvas
          ref={committedCanvasRef}
          aria-label="Committed drawing canvas"
          className="absolute inset-0 h-full w-full"
        />
        <canvas
          ref={liveCanvasRef}
          role="img"
          aria-label="Interactive Dooduo drawing surface"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={commitActiveStroke}
          onPointerCancel={commitActiveStroke}
          className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
        />
      </div>

      {/* Docked Drawing Toolbar Card (Board 4 Private / Shared canvas) */}
      <div className="dooduo-card space-y-3 rounded-[26px] p-3.5">
        {/* Row 1: Tools + Undo/Redo/Bg/Clear */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1" role="group" aria-label="Drawing tools">
            {TOOL_BUTTONS.map(({ id, label, Icon }) => {
              const selected = activeTool === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={label}
                  aria-pressed={selected}
                  onClick={() => handleSelectTool(id)}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3 text-xs font-bold transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                      : 'bg-[var(--dooduo-surface-muted)] text-[var(--dooduo-ink)] hover:opacity-85'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Undo"
              disabled={!canUndo}
              onClick={handleUndo}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] text-[var(--dooduo-ink)] hover:bg-[var(--dooduo-surface-muted)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Redo"
              disabled={!canRedo}
              onClick={handleRedo}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] text-[var(--dooduo-ink)] hover:bg-[var(--dooduo-surface-muted)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
            >
              <Redo2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Canvas backgrounds"
              aria-expanded={openDrawer === 'backgrounds'}
              onClick={() => setOpenDrawer((d) => (d === 'backgrounds' ? 'none' : 'backgrounds'))}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors cursor-pointer ${
                openDrawer === 'backgrounds'
                  ? 'border-[var(--dooduo-ink)] bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                  : 'border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] text-[var(--dooduo-ink)] hover:bg-[var(--dooduo-surface-muted)]'
              }`}
            >
              <Grid2x2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Clear canvas"
              onClick={() => setConfirmClear((c) => !c)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] text-[var(--dooduo-ink-muted)] hover:bg-[var(--dooduo-blush-soft)] hover:text-[var(--dooduo-blush-ink)] cursor-pointer"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Inline Clear Confirmation (never window.confirm) */}
        {confirmClear && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-[var(--dooduo-blush-soft)] px-3.5 py-2.5 text-xs">
            <span className="font-semibold text-[var(--dooduo-blush-ink)]">
              {visibility === 'shared' ? 'Clear your strokes from shared canvas?' : 'Clear this private canvas?'}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-[32px] rounded-full bg-[var(--dooduo-surface)] px-3 font-bold text-[var(--dooduo-ink)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleClearCanvas}
                className="dooduo-btn-primary min-h-[32px] px-3 font-bold cursor-pointer"
              >
                Confirm clear
              </button>
            </div>
          </div>
        )}

        {/* Background Selector Drawer (Board 4 rounded-2xl grid) */}
        {openDrawer === 'backgrounds' && (
          <div className="space-y-2 border-t border-[var(--dooduo-border)] pt-3">
            <p className="text-[11px] font-bold text-[var(--dooduo-ink)]">Choose a background</p>
            <div className="grid grid-cols-3 gap-2">
              {CANVAS_BACKGROUNDS.map((bg) => {
                const selected = doc.background === bg.id;
                return (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() =>
                      setDoc((prev) => ({
                        ...prev,
                        background: bg.id,
                        updatedAt: new Date().toISOString(),
                      }))
                    }
                    className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl border-2 px-2 py-2 text-[11px] font-bold transition-all cursor-pointer ${
                      selected
                        ? 'border-[var(--dooduo-accent)] shadow-xs'
                        : 'border-[var(--dooduo-border)]'
                    }`}
                    style={{ backgroundColor: bg.fillHex, color: '#2B2336' }}
                  >
                    <span className="inline-flex items-center gap-1">
                      {selected && <Check className="h-3 w-3 text-[#CF3B64]" aria-hidden="true" />}
                      <span>{bg.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Row 2: Brush Size Slider + Circular Color Swatches */}
        <div className="space-y-2.5 border-t border-[var(--dooduo-border)] pt-3">
          <div className="flex items-center gap-3">
            <label
              htmlFor="dooduo-brush-size"
              className="text-[11px] font-bold text-[var(--dooduo-ink-muted)] whitespace-nowrap"
            >
              Size {Math.round(activeThickness)}px
            </label>
            <input
              id="dooduo-brush-size"
              type="range"
              min={toolPreset.minThickness}
              max={toolPreset.maxThickness}
              step={0.5}
              value={activeThickness}
              onChange={(e) => setActiveThickness(Number(e.target.value))}
              className="flex-1 accent-[var(--dooduo-accent)] cursor-pointer"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Ink colors">
            {DOODUO_INK_SWATCHES.map((swatch) => {
              const selected =
                activeTool !== 'eraser' &&
                activeColor.toLowerCase() === swatch.hex.toLowerCase();
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  aria-label={`Color ${swatch.name}`}
                  aria-pressed={selected}
                  onClick={() => {
                    setActiveColor(swatch.hex);
                    if (activeTool === 'eraser') handleSelectTool('pen');
                  }}
                  className={`h-7 w-7 rounded-full transition-transform cursor-pointer ${
                    selected
                      ? 'scale-110 ring-2 ring-[var(--dooduo-accent)] ring-offset-2 ring-offset-[var(--dooduo-surface)]'
                      : 'hover:scale-105'
                  }`}
                  style={{ backgroundColor: swatch.hex }}
                />
              );
            })}
            <label
              className="relative inline-flex h-7 w-7 items-center justify-center overflow-hidden rounded-full border border-dashed border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] text-[10px] font-bold text-[var(--dooduo-ink-muted)] hover:border-[var(--dooduo-accent)] cursor-pointer"
              title="Custom hex ink color"
            >
              <span className="sr-only">Custom ink color</span>
              <span aria-hidden="true">+</span>
              <input
                type="color"
                value={activeColor}
                onChange={(e) => {
                  setActiveColor(e.target.value);
                  if (activeTool === 'eraser') handleSelectTool('pen');
                }}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
          </div>
        </div>

        {/* Row 3: Save Draft, Export Preview, Send (Board 4 bottom pill pair) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--dooduo-border)] pt-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleSaveLocalDraft}
              className="dooduo-btn-outline inline-flex min-h-[42px] items-center gap-1.5 px-3.5 text-xs font-bold cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save draft</span>
            </button>
            <button
              type="button"
              onClick={handleExportPreview}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-[var(--dooduo-lavender-soft)] px-3.5 text-xs font-bold text-[var(--dooduo-lavender-ink)] hover:opacity-90 cursor-pointer"
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export PNG</span>
            </button>
          </div>

          <button
            type="button"
            disabled={sending || !sendGuard.allowed}
            onClick={() => void handleSend()}
            title={sendGuard.allowed ? 'Send completed doodle via Supabase' : sendGuard.reason}
            className={`inline-flex min-h-[42px] items-center gap-1.5 px-5 text-xs font-bold transition-colors ${
              sendGuard.allowed
                ? 'dooduo-btn-primary cursor-pointer'
                : 'rounded-full bg-[var(--dooduo-surface-muted)] text-[var(--dooduo-ink-muted)] cursor-not-allowed'
            }`}
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {sending ? 'Sending...' : visibility === 'private' ? 'Private (no send)' : 'Send doodle'}
            </span>
          </button>
        </div>
      </div>

      {/* Inline Feedback Notice */}
      {feedback && (
        <div
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          className={`flex items-start justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium leading-relaxed ${
            feedback.tone === 'error'
              ? 'bg-[var(--dooduo-blush-soft)] text-[var(--dooduo-blush-ink)]'
              : feedback.tone === 'success'
              ? 'bg-[var(--dooduo-mint-soft)] text-[var(--dooduo-mint-ink)]'
              : 'bg-[var(--dooduo-lavender-soft)] text-[var(--dooduo-lavender-ink)]'
          }`}
        >
          <div className="flex items-start gap-2">
            {feedback.tone === 'error' && <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setFeedback(null)}
            className="shrink-0 opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Local Drafts Drawer */}
      {openDrawer === 'drafts' && (
        <div className="dooduo-card space-y-2.5 rounded-[24px] p-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
              Local {visibility === 'private' ? 'Private' : 'Shared'} Drafts
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setDoc(
                    createEmptyDrawingDocument({
                      ownerId: LOCAL_USER_ID,
                      visibility,
                      connectionId: null,
                      title: `${visibility === 'private' ? 'Private' : 'Shared'} Draft ${filteredDrafts.length + 1}`,
                    })
                  );
                  setOpenDrawer('none');
                }}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-full bg-[var(--dooduo-ink)] px-3 text-xs font-bold text-[var(--dooduo-surface)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New</span>
              </button>
              <button
                type="button"
                aria-label="Close drafts"
                onClick={() => setOpenDrawer('none')}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--dooduo-surface-muted)] text-[var(--dooduo-ink)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {filteredDrafts.length === 0 ? (
            <p className="text-xs text-[var(--dooduo-ink-muted)]">
              No local {visibility} drafts yet. Draw on the canvas and click <strong>Save draft</strong> to
              serialize and store structured stroke data locally.
            </p>
          ) : (
            <div className="space-y-2">
              {filteredDrafts.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-3.5 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => handleReopenDraft(entry)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <p className="truncate text-xs font-bold text-[var(--dooduo-ink)]">
                      {entry.title}
                    </p>
                    <p className="text-[11px] text-[var(--dooduo-ink-muted)]">
                      {entry.strokeCount} strokes · {entry.background} · Saved locally (not uploaded)
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${entry.title}`}
                    onClick={() => handleDeleteDraft(entry.id)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--dooduo-ink-muted)] hover:bg-[var(--dooduo-blush-soft)] hover:text-[var(--dooduo-blush-ink)] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Exported PNG Preview Card */}
      {openDrawer === 'export' && previewDataUrl && (
        <div className="dooduo-card space-y-2.5 rounded-[24px] p-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
              Exported PNG Preview (Sharing &amp; Widget Format)
            </h3>
            <button
              type="button"
              aria-label="Close PNG preview"
              onClick={() => setOpenDrawer('none')}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--dooduo-surface-muted)] text-[var(--dooduo-ink)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <img
            src={previewDataUrl}
            alt="Exported doodle PNG preview"
            className="w-full rounded-2xl border border-[var(--dooduo-border)]"
          />
          <div className="flex items-center justify-between text-[11px] text-[var(--dooduo-ink-muted)]">
            <span>Flattened raster PNG generated from structured strokes</span>
            <a
              href={previewDataUrl}
              download={`dooduo-${doc.id.slice(0, 8)}.png`}
              className="font-bold text-[var(--dooduo-accent)] hover:underline"
            >
              Download PNG
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

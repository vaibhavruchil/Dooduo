import React, { useEffect, useMemo, useState } from 'react';
import { CheckCheck, Heart, Info, MailOpen, PenTool, X } from 'lucide-react';
import type { ReceivedDoodleItem } from '../../shared/delivery/types';
import {
  CANVAS_BACKGROUNDS,
  type CanvasBackgroundId,
  type DrawingDocumentV1,
} from '../../shared/drawing/types';
import {
  buildSmoothSvgPath,
  deserializeDrawingDocument,
} from '../../shared/drawing/drawingEngine';
import { DooduoBlob } from '../DoodleMotifs';

interface DoodleRevealPreviewProps {
  item: ReceivedDoodleItem;
  reducedMotion: boolean;
  isLocalPreviewSample: boolean;
  onClose: () => void;
  onMarkViewed: (deliveryId: string) => void;
  onReplyWithDoodle: (item: ReceivedDoodleItem) => void;
}

const VIEWBOX_SIZE = 320;

export function DoodleRevealPreview({
  item,
  reducedMotion,
  isLocalPreviewSample,
  onClose,
  onMarkViewed,
  onReplyWithDoodle,
}: DoodleRevealPreviewProps) {
  const [revealed, setRevealed] = useState(item.status === 'viewed');

  useEffect(() => {
    setRevealed(item.status === 'viewed');
  }, [item.deliveryId, item.status]);

  const parsedDoc = useMemo<DrawingDocumentV1 | null>(() => {
    if (!item.vectorPayload || Object.keys(item.vectorPayload).length === 0) return null;
    try {
      return deserializeDrawingDocument(JSON.stringify(item.vectorPayload));
    } catch {
      return null;
    }
  }, [item.vectorPayload]);

  const bgPreset = useMemo(() => {
    const id: CanvasBackgroundId = parsedDoc?.background ?? 'cream';
    return CANVAS_BACKGROUNDS.find((b) => b.id === id) ?? CANVAS_BACKGROUNDS[1]!;
  }, [parsedDoc]);

  const strokePaths = useMemo(() => {
    if (!parsedDoc) return [];
    return parsedDoc.strokes
      .filter((s) => !s.isUndone && s.tool !== 'eraser')
      .map((s) => ({
        id: s.id,
        d: buildSmoothSvgPath(s.points, VIEWBOX_SIZE, VIEWBOX_SIZE),
        color: s.color,
        thickness: s.thickness,
        opacity: s.opacity,
        cap: s.tool === 'marker' ? ('square' as const) : ('round' as const),
      }));
  }, [parsedDoc]);

  const handleUnseal = () => {
    setRevealed(true);
    onMarkViewed(item.deliveryId);
  };

  const formattedTime = new Date(item.deliveredAt ?? item.createdAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Doodle from ${item.senderName}`}
      className="dooduo-card space-y-3.5 rounded-[28px] p-4"
    >
      {/* Header matching Board 5 Doodle detail */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <DooduoBlob tone="lavender" wink className="h-9 w-9 shrink-0" />
          <div>
            <p className="font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
              From {item.senderName}
            </p>
            <p className="text-[11px] font-medium text-[var(--dooduo-ink-muted)]">
              Received {formattedTime} · {revealed ? 'Viewed' : 'Unopened surprise'}
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close doodle reveal"
          onClick={onClose}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] text-[var(--dooduo-ink)] hover:bg-[var(--dooduo-surface-muted)] cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Honest preview notice */}
      <div className="flex items-start gap-2 rounded-2xl bg-[var(--dooduo-canvas)] px-3 py-2 text-[11px] leading-relaxed text-[var(--dooduo-ink-muted)]">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--dooduo-accent)]" aria-hidden="true" />
        <span className="min-w-0">
          <strong className="font-bold text-[var(--dooduo-ink)]">Web Reveal Preview:</strong>{' '}
          Native mobile animation runs on React Native Reanimated in{' '}
          <code className="break-all font-mono">/mobile/src/components/DoodleRevealModal.tsx</code>
          {isLocalPreviewSample ? ' · Local interactive sample (no push sent).' : '.'}
        </span>
      </div>

      {/* Stage: Sealed Envelope vs Revealed Doodle Card */}
      {!revealed ? (
        <div className="overflow-hidden rounded-[24px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)]">
          {/* Folded Envelope Flap */}
          <div className="relative flex h-24 items-end justify-center border-b border-[var(--dooduo-border)] bg-[var(--dooduo-blush-soft)] pb-3">
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-full bg-[var(--dooduo-accent)] text-white shadow-sm ${
                reducedMotion ? '' : 'dooduo-envelope-float'
              }`}
            >
              <Heart className="h-5 w-5" aria-hidden="true" />
            </div>
          </div>

          <div className="space-y-3 p-5 text-center">
            <div className="space-y-1">
              <h3 className="font-display text-lg font-extrabold text-[var(--dooduo-ink)]">
                A little surprise from {item.senderName}
              </h3>
              <p className="text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
                Tap below to unseal the envelope and reveal the doodle inside.
              </p>
            </div>
            <button
              type="button"
              onClick={handleUnseal}
              className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 text-sm font-bold cursor-pointer"
            >
              <MailOpen className="h-4 w-4" aria-hidden="true" />
              <span>Open surprise</span>
            </button>
          </div>
        </div>
      ) : (
        <div className={`space-y-3 ${reducedMotion ? '' : 'dooduo-card-reveal'}`}>
          {/* Reconstructed Doodle Card (resilient even when raster preview is missing) */}
          <div
            className="relative aspect-square w-full overflow-hidden rounded-[24px] border border-[var(--dooduo-border)] shadow-xs"
            style={{ backgroundColor: bgPreset.fillHex }}
          >
            <svg
              viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
              className="h-full w-full"
              role="img"
              aria-label={`Revealed doodle artwork from ${item.senderName}`}
            >
              {bgPreset.id === 'grid' &&
                bgPreset.gridHex &&
                Array.from({ length: 11 }, (_, idx) => {
                  const pos = (idx + 1) * 26;
                  return (
                    <g key={idx}>
                      <line
                        x1={pos}
                        y1={0}
                        x2={pos}
                        y2={VIEWBOX_SIZE}
                        stroke={bgPreset.gridHex}
                        strokeWidth={1}
                      />
                      <line
                        x1={0}
                        y1={pos}
                        x2={VIEWBOX_SIZE}
                        y2={pos}
                        stroke={bgPreset.gridHex}
                        strokeWidth={1}
                      />
                    </g>
                  );
                })}
              {strokePaths.map((st) => (
                <path
                  key={st.id}
                  d={st.d}
                  fill="none"
                  stroke={st.color}
                  strokeWidth={st.thickness}
                  strokeLinecap={st.cap}
                  strokeLinejoin="round"
                  strokeOpacity={st.opacity}
                />
              ))}
            </svg>
          </div>

          {item.caption && (
            <div className="rounded-2xl bg-[var(--dooduo-canvas)] px-4 py-2.5 text-center">
              <p className="font-display text-sm font-bold text-[var(--dooduo-ink)]">
                “{item.caption}”
              </p>
            </div>
          )}

          <div className="flex items-center justify-between rounded-2xl bg-[var(--dooduo-mint-soft)] px-3.5 py-2 text-[11px] font-semibold text-[var(--dooduo-mint-ink)]">
            <span className="inline-flex items-center gap-1.5">
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Status: Viewed</span>
            </span>
            <span>Preserved in history</span>
          </div>

          <button
            type="button"
            onClick={() => onReplyWithDoodle(item)}
            className="dooduo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 text-sm font-bold cursor-pointer"
          >
            <PenTool className="h-4 w-4" aria-hidden="true" />
            <span>Reply with a doodle</span>
          </button>
        </div>
      )}
    </div>
  );
}

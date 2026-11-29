import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCheck,
  Clock,
  Info,
  Mail,
  PenTool,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import {
  DELIVERY_STATUS_DEFINITIONS,
  type DoodleDeliveryStatus,
  type ReceivedDoodleItem,
} from '../../shared/delivery/types';
import {
  DEFAULT_PUSH_NOTIFICATION_BODY,
  reconcileInboxItems,
} from '../../shared/delivery/deliveryEngine';
import {
  fetchRecipientInbox,
  markReceivedDoodleViewed,
} from '../../shared/delivery/deliveryService';
import { serializeDrawingDocument } from '../../shared/drawing/drawingEngine';
import type { DrawingDocumentV1 } from '../../shared/drawing/types';
import { DooduoBlob, DooduoHeartArt } from '../DoodleMotifs';
import { DoodleRevealPreview } from './DoodleRevealPreview';

interface RecipientInboxPanelProps {
  reducedMotion: boolean;
  onQuickReply: (replyContext: { doodleId: string; senderName: string }) => void;
}

function buildLocalPreviewSampleItems(): ReceivedDoodleItem[] {
  const sampleDoc1: DrawingDocumentV1 = {
    schemaVersion: 1,
    id: '44444444-4444-4444-8444-444444444401',
    title: 'Morning Coffee Heart',
    visibility: 'shared',
    connectionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    ownerId: '11111111-1111-4111-8111-111111111111',
    background: 'cream',
    aspectRatio: 1,
    revision: 1,
    syncStatus: 'local_only',
    createdAt: '2026-11-29T09:15:00Z',
    updatedAt: '2026-11-29T09:15:00Z',
    strokes: [
      {
        id: 'st-sample-1',
        clientOperationId: 'op-sample-1',
        userId: '11111111-1111-4111-8111-111111111111',
        doodleId: '44444444-4444-4444-8444-444444444401',
        tool: 'marker',
        color: '#DF7B97',
        thickness: 14,
        opacity: 0.4,
        points: [
          { x: 0.22, y: 0.72 },
          { x: 0.5, y: 0.66 },
          { x: 0.78, y: 0.72 },
        ],
        createdAt: '2026-11-29T09:15:00Z',
        order: 1,
      },
      {
        id: 'st-sample-2',
        clientOperationId: 'op-sample-2',
        userId: '11111111-1111-4111-8111-111111111111',
        doodleId: '44444444-4444-4444-8444-444444444401',
        tool: 'pen',
        color: '#A83C5B',
        thickness: 5.5,
        opacity: 1,
        points: [
          { x: 0.5, y: 0.36 },
          { x: 0.42, y: 0.24 },
          { x: 0.28, y: 0.3 },
          { x: 0.32, y: 0.48 },
          { x: 0.5, y: 0.62 },
          { x: 0.68, y: 0.48 },
          { x: 0.72, y: 0.3 },
          { x: 0.58, y: 0.24 },
          { x: 0.5, y: 0.36 },
        ],
        createdAt: '2026-11-29T09:15:05Z',
        order: 2,
      },
      {
        id: 'st-sample-3',
        clientOperationId: 'op-sample-3',
        userId: '11111111-1111-4111-8111-111111111111',
        doodleId: '44444444-4444-4444-8444-444444444401',
        tool: 'pencil',
        color: '#6A5ACD',
        thickness: 3.5,
        opacity: 0.7,
        points: [
          { x: 0.76, y: 0.22 },
          { x: 0.81, y: 0.16 },
          { x: 0.86, y: 0.22 },
          { x: 0.81, y: 0.28 },
          { x: 0.76, y: 0.22 },
        ],
        createdAt: '2026-11-29T09:15:10Z',
        order: 3,
      },
    ],
  };

  const sampleDoc2: DrawingDocumentV1 = {
    schemaVersion: 1,
    id: '44444444-4444-4444-8444-444444444402',
    title: 'Goodnight Star',
    visibility: 'shared',
    connectionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    ownerId: '11111111-1111-4111-8111-111111111111',
    background: 'lavender',
    aspectRatio: 1,
    revision: 1,
    syncStatus: 'local_only',
    createdAt: '2026-11-28T21:40:00Z',
    updatedAt: '2026-11-28T21:40:00Z',
    strokes: [
      {
        id: 'st-sample-older-1',
        clientOperationId: 'op-sample-older-1',
        userId: '11111111-1111-4111-8111-111111111111',
        doodleId: '44444444-4444-4444-8444-444444444402',
        tool: 'pen',
        color: '#25212E',
        thickness: 5,
        opacity: 1,
        points: [
          { x: 0.5, y: 0.18 },
          { x: 0.58, y: 0.42 },
          { x: 0.82, y: 0.42 },
          { x: 0.62, y: 0.56 },
          { x: 0.7, y: 0.8 },
          { x: 0.5, y: 0.66 },
          { x: 0.3, y: 0.8 },
          { x: 0.38, y: 0.56 },
          { x: 0.18, y: 0.42 },
          { x: 0.42, y: 0.42 },
          { x: 0.5, y: 0.18 },
        ],
        createdAt: '2026-11-28T21:40:00Z',
        order: 1,
      },
    ],
  };

  return [
    {
      deliveryId: 'preview-del-latest',
      doodleId: sampleDoc1.id,
      connectionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      senderId: sampleDoc1.ownerId,
      senderName: 'Partner (Preview Sample)',
      senderAvatarPath: null,
      recipientId: '22222222-2222-4222-8222-222222222222',
      status: 'delivered',
      caption: 'Thinking of you this morning',
      vectorPayload: JSON.parse(serializeDrawingDocument(sampleDoc1)) as Record<string, unknown>,
      previewStoragePath: null,
      replyToDoodleId: null,
      deliveredAt: '2026-11-29T09:15:12Z',
      viewedAt: null,
      createdAt: '2026-11-29T09:15:12Z',
    },
    {
      deliveryId: 'preview-del-older',
      doodleId: sampleDoc2.id,
      connectionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      senderId: sampleDoc2.ownerId,
      senderName: 'Partner (Preview Sample)',
      senderAvatarPath: null,
      recipientId: '22222222-2222-4222-8222-222222222222',
      status: 'viewed',
      caption: 'Sweet dreams',
      vectorPayload: JSON.parse(serializeDrawingDocument(sampleDoc2)) as Record<string, unknown>,
      previewStoragePath: null,
      replyToDoodleId: null,
      deliveredAt: '2026-11-28T21:40:05Z',
      viewedAt: '2026-11-28T21:42:18Z',
      createdAt: '2026-11-28T21:40:05Z',
    },
  ];
}

const ORDERED_STATUSES: readonly DoodleDeliveryStatus[] = [
  'draft',
  'queued',
  'processing',
  'delivered',
  'viewed',
  'failed',
];

let cachedLocalPreviewItems: ReceivedDoodleItem[] | null = null;

export function RecipientInboxPanel({
  reducedMotion,
  onQuickReply,
}: RecipientInboxPanelProps) {
  const initialReconciled = cachedLocalPreviewItems
    ? reconcileInboxItems([], cachedLocalPreviewItems)
    : null;
  const [items, setItems] = useState<ReceivedDoodleItem[]>(initialReconciled?.items ?? []);
  const [unreadCount, setUnreadCount] = useState(initialReconciled?.unreadCount ?? 0);
  const [isLocalPreviewSample, setIsLocalPreviewSample] = useState(
    cachedLocalPreviewItems !== null
  );
  const [loading, setLoading] = useState(false);
  const [backendNotice, setBackendNotice] = useState<string | null>(
    cachedLocalPreviewItems !== null
      ? 'Local preview sample loaded to inspect the envelope reveal and inbox history (no backend push or database write occurred).'
      : null
  );
  const [activeReveal, setActiveReveal] = useState<ReceivedDoodleItem | null>(null);
  const [showLifecycle, setShowLifecycle] = useState(false);

  const handleRefreshLiveInbox = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchRecipientInbox({ limit: 30 });
      if (!res.ok) {
        if (!cachedLocalPreviewItems) {
          setBackendNotice(res.error ?? 'Could not reach Supabase inbox.');
        }
        return;
      }
      cachedLocalPreviewItems = null;
      setIsLocalPreviewSample(false);
      setBackendNotice(null);
      const reconciled = reconcileInboxItems([], res.data?.items ?? []);
      setItems(reconciled.items);
      setUnreadCount(reconciled.unreadCount);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!cachedLocalPreviewItems) {
      void handleRefreshLiveInbox();
    }
  }, [handleRefreshLiveInbox]);

  const handleLoadLocalPreviewSample = () => {
    const sample = buildLocalPreviewSampleItems();
    const reconciled = reconcileInboxItems([], sample);
    cachedLocalPreviewItems = reconciled.items;
    setItems(reconciled.items);
    setUnreadCount(reconciled.unreadCount);
    setIsLocalPreviewSample(true);
    setBackendNotice(
      'Local preview sample loaded to inspect the envelope reveal and inbox history (no backend push or database write occurred).'
    );
  };

  const handleMarkViewed = async (deliveryId: string) => {
    const nowIso = new Date().toISOString();
    if (!isLocalPreviewSample) {
      await markReceivedDoodleViewed(deliveryId);
    }
    setItems((prev) => {
      const next = prev.map((entry) =>
        entry.deliveryId === deliveryId
          ? { ...entry, status: 'viewed' as const, viewedAt: entry.viewedAt ?? nowIso }
          : entry
      );
      const reconciled = reconcileInboxItems([], next);
      if (isLocalPreviewSample) {
        cachedLocalPreviewItems = reconciled.items;
      }
      setUnreadCount(reconciled.unreadCount);
      return reconciled.items;
    });
    setActiveReveal((prev) =>
      prev && prev.deliveryId === deliveryId
        ? { ...prev, status: 'viewed', viewedAt: prev.viewedAt ?? nowIso }
        : prev
    );
  };

  const latestDoodle = items[0] ?? null;
  const olderDoodles = items.slice(1);

  if (activeReveal) {
    return (
      <DoodleRevealPreview
        item={activeReveal}
        reducedMotion={reducedMotion}
        isLocalPreviewSample={isLocalPreviewSample}
        onClose={() => setActiveReveal(null)}
        onMarkViewed={(id) => void handleMarkViewed(id)}
        onReplyWithDoodle={(d) => {
          setActiveReveal(null);
          onQuickReply({ doodleId: d.doodleId, senderName: d.senderName });
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[var(--dooduo-ink)]">
            Received Doodles
          </h2>
          <p className="text-xs text-[var(--dooduo-ink-muted)]">
            Latest doodle prioritized · Full history preserved
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void handleRefreshLiveInbox()}
          aria-label="Refresh live Supabase inbox"
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] px-3.5 text-xs font-bold text-[var(--dooduo-ink)] shadow-xs hover:bg-[var(--dooduo-surface-muted)] cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Sync</span>
        </button>
      </div>

      {/* Honest Backend / Preview Notice */}
      {backendNotice && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium leading-relaxed ${
            isLocalPreviewSample
              ? 'bg-[var(--dooduo-lavender-soft)] text-[var(--dooduo-lavender-ink)]'
              : 'bg-[var(--dooduo-surface)] text-[var(--dooduo-ink-muted)] border border-[var(--dooduo-border)]'
          }`}
        >
          {isLocalPreviewSample ? (
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--dooduo-accent)]" aria-hidden="true" />
          )}
          <span>{backendNotice}</span>
        </div>
      )}

      {/* Latest Received Doodle Card (Board 3 Home card & Home empty state) */}
      <div className="dooduo-card space-y-3.5 rounded-[26px] p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--dooduo-ink)]">
            <Sparkles className="h-4 w-4 text-[var(--dooduo-accent)]" aria-hidden="true" />
            <span>Latest received doodle</span>
          </div>
          {unreadCount > 0 && (
            <span className="rounded-full bg-[var(--dooduo-accent)] px-2.5 py-0.5 text-[11px] font-bold text-white">
              {unreadCount} unread
            </span>
          )}
        </div>

        {!latestDoodle ? (
          <div className="flex flex-col items-center space-y-3 py-4 text-center">
            <DooduoBlob tone="mint" className="h-14 w-14" />
            <div className="space-y-1">
              <p className="font-display text-base font-extrabold text-[var(--dooduo-ink)]">
                Your inbox is quiet right now
              </p>
              <p className="max-w-xs text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
                Connect Supabase and pair two accounts to receive live doodles, or load a clearly labeled
                local sample to preview the reveal animation.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLoadLocalPreviewSample}
              className="dooduo-btn-primary inline-flex min-h-[44px] items-center justify-center gap-2 px-5 text-xs font-bold cursor-pointer"
            >
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Preview reveal animation (local sample)</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Soft blush doodle preview frame matching Board 3 Home */}
            <div className="flex h-36 items-center justify-center rounded-[22px] bg-[var(--dooduo-blush-soft)] p-3">
              <DooduoHeartArt className="h-28 w-28" />
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <DooduoBlob tone="lavender" wink className="h-9 w-9 shrink-0" />
                <div className="min-w-0">
                  <p className="truncate font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
                    {latestDoodle.senderName}
                  </p>
                  <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[var(--dooduo-ink-muted)]">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    <span>
                      {new Date(latestDoodle.deliveredAt ?? latestDoodle.createdAt).toLocaleString(
                        undefined,
                        { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
                      )}
                    </span>
                  </p>
                </div>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                  latestDoodle.status === 'viewed'
                    ? 'bg-[var(--dooduo-mint-soft)] text-[var(--dooduo-mint-ink)]'
                    : 'bg-[var(--dooduo-blush-soft)] text-[var(--dooduo-blush-ink)]'
                }`}
              >
                {latestDoodle.status === 'viewed' ? (
                  <>
                    <CheckCheck className="h-3 w-3" aria-hidden="true" />
                    <span>Viewed</span>
                  </>
                ) : (
                  <span>Delivered · Unopened</span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveReveal(latestDoodle)}
                className="dooduo-btn-primary inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 px-4 text-xs font-bold cursor-pointer"
              >
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{latestDoodle.status === 'viewed' ? 'Open doodle' : 'Open surprise'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onQuickReply({
                    doodleId: latestDoodle.doodleId,
                    senderName: latestDoodle.senderName,
                  })
                }
                className="dooduo-btn-outline inline-flex min-h-[44px] items-center justify-center gap-1.5 px-4 text-xs font-bold cursor-pointer"
              >
                <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Quick reply</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Older Received History (Board 3 Recent activity grouped card) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-bold text-[var(--dooduo-ink)]">
            Received history ({items.length})
          </h3>
          <button
            type="button"
            onClick={() => setShowLifecycle((v) => !v)}
            className="text-[11px] font-bold text-[var(--dooduo-accent)] hover:underline cursor-pointer"
          >
            {showLifecycle ? 'Hide status guide' : 'Delivery status guide'}
          </button>
        </div>

        {olderDoodles.length === 0 ? (
          <p className="px-1 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
            When newer doodles arrive, only the latest pointer updates — every older doodle remains
            preserved here.
          </p>
        ) : (
          <div className="dooduo-card divide-y divide-[var(--dooduo-border)] overflow-hidden rounded-[22px]">
            {olderDoodles.map((entry) => (
              <div key={entry.deliveryId} className="flex items-center justify-between gap-2.5 px-3.5 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--dooduo-lavender-soft)] text-[var(--dooduo-lavender-ink)]">
                    <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-[var(--dooduo-ink)]">
                      {entry.caption ?? `Doodle from ${entry.senderName}`}
                    </p>
                    <p className="text-[11px] text-[var(--dooduo-ink-muted)]">
                      {entry.senderName} ·{' '}
                      {new Date(entry.deliveredAt ?? entry.createdAt).toLocaleDateString()} ·{' '}
                      {entry.status === 'viewed' ? 'Viewed' : 'Delivered'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveReveal(entry)}
                  className="min-h-[34px] shrink-0 rounded-full bg-[var(--dooduo-lavender-soft)] px-3 text-xs font-bold text-[var(--dooduo-lavender-ink)] hover:opacity-90 cursor-pointer"
                >
                  Open
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Push Privacy & Status Semantics Guide */}
      {showLifecycle && (
        <div className="dooduo-card space-y-2.5 rounded-[22px] p-4 text-xs">
          <div className="flex items-start gap-2 rounded-2xl bg-[var(--dooduo-peach-soft)] p-3 text-[11px] font-medium text-[var(--dooduo-peach-ink)]">
            <Bell className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              <strong>Default lock-screen push:</strong> “{DEFAULT_PUSH_NOTIFICATION_BODY}” — never
              exposes doodle content or private image URLs.
            </span>
          </div>
          <div className="space-y-1.5">
            {ORDERED_STATUSES.map((st) => {
              const info = DELIVERY_STATUS_DEFINITIONS[st];
              return (
                <div key={st} className="flex items-start gap-2 text-[11px]">
                  <span className="w-20 shrink-0 font-mono font-bold text-[var(--dooduo-ink)]">
                    {info.label}
                  </span>
                  <span className="text-[var(--dooduo-ink-muted)]">{info.meaning}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

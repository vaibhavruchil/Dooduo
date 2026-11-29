import React, { useState } from 'react';
import {
  AlertCircle,
  Heart,
  Info,
  Lock,
  MailOpen,
  Smartphone,
  Sparkles,
  Unlink,
} from 'lucide-react';
import {
  DOODUO_IOS_APP_GROUP,
  DOODUO_WIDGET_DISCONNECTED_COPY,
  DOODUO_WIDGET_EMPTY_COPY,
  DOODUO_WIDGET_IMAGE_MISSING_COPY,
  WIDGET_SIZE_SPECS,
  type WidgetSizeClass,
} from '../../shared/widgets/types';
import {
  DooduoBlob,
  DooduoCatArt,
  DooduoFlowerArt,
  DooduoHeartArt,
  type BlobTone,
} from '../DoodleMotifs';

type PreviewWidgetState = 'empty' | 'ready' | 'image_missing' | 'disconnected' | 'error';

const STATE_OPTIONS: ReadonlyArray<{ id: PreviewWidgetState; label: string }> = [
  { id: 'ready', label: 'Latest' },
  { id: 'empty', label: 'Empty' },
  { id: 'image_missing', label: 'No Image' },
  { id: 'disconnected', label: 'Unpaired' },
  { id: 'error', label: 'Error' },
];

/**
 * Strictly labeled visual design reference for Phase 5 Native Home-Screen Widgets.
 * Does NOT execute Android Glance or iOS WidgetKit code — native implementations
 * reside in `/mobile/targets/android-widget/` and `/mobile/targets/ios-widget/`.
 */
export function WidgetPreviewCard() {
  const [sizeClass, setSizeClass] = useState<WidgetSizeClass>('medium');
  const [widgetState, setWidgetState] = useState<PreviewWidgetState>('ready');

  const sizeSpec =
    WIDGET_SIZE_SPECS.find((s) => s.id === sizeClass) ?? WIDGET_SIZE_SPECS[1]!;

  const containerClass =
    sizeClass === 'small'
      ? 'mx-auto w-[164px] h-[164px]'
      : sizeClass === 'medium'
      ? 'w-full h-[156px]'
      : 'w-full h-[260px]';

  const frameTintClass =
    widgetState !== 'ready'
      ? 'bg-[var(--dooduo-canvas)]'
      : sizeClass === 'small'
      ? 'bg-[var(--dooduo-peach-soft)]'
      : sizeClass === 'medium'
      ? 'bg-[var(--dooduo-lavender-soft)]'
      : 'bg-[var(--dooduo-blush-soft)]';

  const renderFallback = () => {
    const config: {
      icon: typeof Heart;
      tone: BlobTone;
      badge: string;
      title: string;
      body: string;
    } =
      widgetState === 'image_missing'
        ? {
            icon: MailOpen,
            tone: 'blush',
            badge: 'New',
            title: 'From Partner',
            body: DOODUO_WIDGET_IMAGE_MISSING_COPY,
          }
        : widgetState === 'disconnected'
        ? {
            icon: Unlink,
            tone: 'neutral',
            badge: 'Dooduo',
            title: 'Not connected',
            body: DOODUO_WIDGET_DISCONNECTED_COPY,
          }
        : widgetState === 'error'
        ? {
            icon: AlertCircle,
            tone: 'butter',
            badge: 'Dooduo',
            title: 'Tap to refresh',
            body: 'Open Dooduo to load your latest doodle.',
          }
        : {
            icon: Heart,
            tone: 'mint',
            badge: 'For two',
            title: 'Dooduo',
            body: DOODUO_WIDGET_EMPTY_COPY,
          };

    const Icon = config.icon;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 px-2 text-center">
        <DooduoBlob tone={config.tone} className="h-10 w-10" />
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--dooduo-surface)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--dooduo-accent)]">
          <Icon className="h-2.5 w-2.5" aria-hidden="true" />
          <span>{config.badge}</span>
        </span>
        <p className="font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
          {config.title}
        </p>
        <p className="line-clamp-2 text-[11px] leading-snug text-[var(--dooduo-ink-muted)]">
          {config.body}
        </p>
      </div>
    );
  };

  return (
    <section
      aria-label="Phase 5 Native Home-Screen Widget Layout Reference"
      className="dooduo-card space-y-3 rounded-[26px] p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--dooduo-blush-soft)] text-[var(--dooduo-accent)]">
            <Smartphone className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
              Phase 5 Native Widgets · Visual Layout Reference
            </h3>
            <p className="text-[11px] text-[var(--dooduo-ink-muted)]">
              Android Jetpack Glance &amp; iOS WidgetKit ({DOODUO_IOS_APP_GROUP})
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--dooduo-surface-muted)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--dooduo-ink-muted)]">
          <Lock className="h-2.5 w-2.5" aria-hidden="true" />
          Preview only
        </span>
      </div>

      {/* Honest disclaimer */}
      <div className="flex items-start gap-2 rounded-2xl bg-[var(--dooduo-canvas)] px-3 py-2 text-[11px] leading-relaxed text-[var(--dooduo-ink-muted)]">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--dooduo-accent)]" aria-hidden="true" />
        <span>
          Design preview only (not native widget verification). Real Kotlin Glance &amp; SwiftUI
          WidgetKit code lives in <code className="font-mono">/mobile/targets/</code>.
        </span>
      </div>

      {/* Size selector (Board 5 dark-plum active pill group) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Widget size layout preview"
          className="inline-flex rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] p-0.5"
        >
          {WIDGET_SIZE_SPECS.map((spec) => (
            <button
              key={spec.id}
              type="button"
              aria-pressed={sizeClass === spec.id}
              onClick={() => setSizeClass(spec.id)}
              className={`min-h-[32px] rounded-full px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                sizeClass === spec.id
                  ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                  : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
              }`}
            >
              {spec.label}
            </button>
          ))}
        </div>
        <span className="font-mono text-[10px] font-medium text-[var(--dooduo-ink-muted)]">
          {sizeSpec.androidCells} · {sizeSpec.iosFamily}
        </span>
      </div>

      {/* State selector */}
      <div
        role="group"
        aria-label="Widget state preview"
        className="flex flex-wrap gap-1.5"
      >
        {STATE_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={widgetState === opt.id}
            onClick={() => setWidgetState(opt.id)}
            className={`min-h-[28px] rounded-full border px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
              widgetState === opt.id
                ? 'border-[var(--dooduo-accent-border)] bg-[var(--dooduo-blush-soft)] text-[var(--dooduo-accent)]'
                : 'border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Rendered Widget Frame matching Board 5 Widget sizes & Widget style */}
      <div
        data-testid="widget-design-preview-frame"
        className={`${containerClass} ${frameTintClass} relative overflow-hidden rounded-[28px] border border-[var(--dooduo-border)] p-3.5 shadow-sm transition-all`}
      >
        {widgetState !== 'ready' ? (
          renderFallback()
        ) : sizeClass === 'small' ? (
          <div className="flex h-full flex-col justify-between">
            <div className="flex flex-1 items-center justify-center">
              <DooduoCatArt className="h-24 w-24" />
            </div>
            <div className="flex items-center justify-between px-0.5">
              <span className="truncate font-display text-[11px] font-extrabold text-[var(--dooduo-ink)]">
                from Partner ♡
              </span>
              <span
                className="h-2 w-2 rounded-full bg-[var(--dooduo-accent)]"
                aria-label="Unread doodle indicator"
              />
            </div>
          </div>
        ) : sizeClass === 'medium' ? (
          <div className="flex h-full items-center gap-3">
            <div className="flex h-full w-[114px] shrink-0 items-center justify-center rounded-[20px] bg-[var(--dooduo-surface)]/80 p-1">
              <DooduoFlowerArt className="h-24 w-24" />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--dooduo-surface)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--dooduo-accent)]">
                  <Heart className="h-2.5 w-2.5" aria-hidden="true" />
                  New surprise
                </span>
                <p className="truncate font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
                  from Partner ♡
                </p>
                <p className="line-clamp-2 text-[11px] text-[var(--dooduo-ink-muted)]">
                  “Thinking of you today”
                </p>
              </div>
              <p className="text-[11px] font-bold text-[var(--dooduo-accent)]">
                Tap to open &amp; reply
              </p>
            </div>
          </div>
        ) : (
          <div className="relative flex h-full flex-col justify-between">
            {/* Subtle mint washi tape accent matching Board 5 Polaroid widget */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-2 left-1/2 h-3.5 w-14 -translate-x-1/2 -rotate-2 rounded-xs bg-[var(--dooduo-mint-soft)] opacity-90"
            />
            <div className="flex items-center justify-between">
              <p className="truncate font-display text-sm font-extrabold text-[var(--dooduo-ink)]">
                from Partner ♡
              </p>
              <span className="rounded-full bg-[var(--dooduo-surface)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--dooduo-accent)]">
                New
              </span>
            </div>
            <div className="my-2 flex flex-1 items-center justify-center rounded-[22px] bg-[var(--dooduo-surface)] p-2 shadow-xs">
              <DooduoHeartArt className="h-32 w-32" />
            </div>
            <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--dooduo-ink)]">
              <span className="truncate">“Thinking of you today”</span>
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--dooduo-accent)]" aria-hidden="true" />
            </div>
          </div>
        )}
      </div>

      <p className="text-[10px] leading-relaxed text-[var(--dooduo-ink-muted)]">
        Deep link: <code className="font-mono">dooduo://doodle/&#123;id&#125;</code> · Cache purges
        immediately on logout or disconnect. OS refresh timing is governed by Android WorkManager
        &amp; iOS WidgetKit budgets.
      </p>
    </section>
  );
}

import React, { useState } from 'react';
import {
  AlertCircle,
  Bell,
  Camera,
  ChevronRight,
  CloudOff,
  Flame,
  HeartHandshake,
  Home,
  Images,
  Lock,
  Moon,
  Palette,
  PenTool,
  RefreshCw,
  Shield,
  Sparkles,
  Type,
  Users,
} from 'lucide-react';
import {
  DOODUO_NAV_TABS,
  type NavTabId,
  type ThemeMode,
} from '../shared/theme/tokens';
import { getSupabaseBundle } from '../shared/lib/supabase';
import { DooduoBlob, DooduoDuoBlobs } from './DoodleMotifs';
import {
  Phase2FlowController,
  type Phase2ScreenId,
} from './phase2/Phase2FlowController';
import { DoodleStudioPrototype } from './phase3/DoodleStudioPrototype';
import { RecipientInboxPanel } from './phase4/RecipientInboxPanel';
import { WidgetPreviewCard } from './phase5/WidgetPreviewCard';
import { SharedMemoriesPreview } from './phase6/SharedMemoriesPreview';

export type PreviewUiState = 'empty' | 'loading' | 'offline' | 'error' | 'success';

interface MobileAppShellProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  uiState: PreviewUiState;
  onSelectUiState: (state: PreviewUiState) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  reducedMotion: boolean;
  onToggleReducedMotion: () => void;
  streakReminders: boolean;
  onToggleStreakReminders: () => void;
  hideLockScreenPreview: boolean;
  onToggleHideLockScreenPreview: () => void;
  onJumpToSetup: () => void;
}

const TAB_ICONS: Record<NavTabId, React.ComponentType<{ className?: string }>> = {
  home: Home,
  canvas: PenTool,
  memories: Images,
  together: Sparkles,
  us: HeartHandshake,
};

function PreferenceToggleRow({
  id,
  label,
  description,
  checked,
  onChange,
  icon: Icon,
  iconBg,
  iconColor,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: () => void;
  icon: React.ComponentType<{ className?: string }>;
  iconBg: string;
  iconColor: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-3.5">
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
          style={{ backgroundColor: iconBg, color: iconColor }}
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <label
            htmlFor={id}
            className="block text-sm font-bold text-[var(--dooduo-ink)] cursor-pointer"
          >
            {label}
          </label>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
            {description}
          </p>
        </div>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onChange}
        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
          checked
            ? 'bg-[var(--dooduo-accent)]'
            : 'bg-[var(--dooduo-surface-muted)] border border-[var(--dooduo-border)]'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export function MobileAppShell({
  activeTab,
  onSelectTab,
  uiState,
  onSelectUiState,
  theme,
  onToggleTheme,
  reducedMotion,
  onToggleReducedMotion,
  streakReminders,
  onToggleStreakReminders,
  hideLockScreenPreview,
  onToggleHideLockScreenPreview,
  onJumpToSetup,
}: MobileAppShellProps) {
  const [homeMode, setHomeMode] = useState<'inbox' | 'pairing'>('inbox');
  const [replyContext, setReplyContext] = useState<{ doodleId: string; senderName: string } | null>(
    null
  );
  const [phase2Screen, setPhase2Screen] = useState<Phase2ScreenId>('welcome');
  const supabaseBundle = getSupabaseBundle();

  const renderStateOverride = () => {
    if (uiState === 'loading') {
      const shimmerClass = reducedMotion ? '' : 'animate-pulse';
      return (
        <div
          role="status"
          aria-live="polite"
          aria-label="Loading Dooduo workspace"
          className="space-y-4 py-3"
        >
          <div className={`h-44 w-full rounded-[24px] bg-[var(--dooduo-surface-muted)] ${shimmerClass}`} />
          <div className={`h-5 w-2/3 rounded-full bg-[var(--dooduo-surface-muted)] ${shimmerClass}`} />
          <div className={`h-4 w-full rounded-full bg-[var(--dooduo-surface-muted)] ${shimmerClass}`} />
          <div className={`h-4 w-4/5 rounded-full bg-[var(--dooduo-surface-muted)] ${shimmerClass}`} />
          <p className="pt-2 text-center text-xs text-[var(--dooduo-ink-muted)]">
            Loading cached state and checking connection sync...
          </p>
        </div>
      );
    }

    if (uiState === 'offline') {
      return (
        <div role="status" aria-live="polite" className="space-y-3.5">
          {/* Matches Board 9 Offline and sync warm butter-yellow banner */}
          <div className="flex items-start gap-3 rounded-[20px] bg-[var(--dooduo-peach-soft)] p-4">
            <CloudOff
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--dooduo-peach-ink)]"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h3 className="font-display text-base font-extrabold text-[var(--dooduo-ink)]">
                You are offline
              </h3>
              <p className="text-xs leading-relaxed text-[var(--dooduo-peach-ink)]">
                Doodles and drafts created offline are saved in local SQLite and queued with an
                idempotent operation ID. Dooduo never marks queued items as delivered until the
                server confirms receipt.
              </p>
            </div>
          </div>

          <div className="dooduo-card flex items-center justify-between gap-3 rounded-[20px] px-4 py-3.5">
            <div className="flex items-center gap-2.5">
              <DooduoBlob tone="butter" className="h-9 w-9 shrink-0" />
              <span className="text-xs font-semibold text-[var(--dooduo-ink-muted)]">
                0 pending items in queue
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSelectUiState('empty')}
              className="dooduo-btn-primary inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 text-xs font-bold transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reconnect</span>
            </button>
          </div>
        </div>
      );
    }

    if (uiState === 'error') {
      return (
        <div
          role="alert"
          className="dooduo-card space-y-4 rounded-[24px] p-6 text-center"
        >
          <div className="mx-auto flex justify-center">
            <DooduoBlob tone="blush" className="h-14 w-14" />
          </div>
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--dooduo-blush-ink)]">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Connection paused</span>
            </div>
            <h3 className="font-display text-lg font-extrabold text-[var(--dooduo-ink)]">
              Could not reach your Dooduo space
            </h3>
            <p className="text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
              Your local drafts remain intact. No changes were lost or falsely marked as sent.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSelectUiState('empty')}
            className="dooduo-btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold transition-colors cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Try again</span>
          </button>
        </div>
      );
    }

    if (uiState === 'success') {
      return (
        <div
          role="status"
          aria-live="polite"
          className="dooduo-card space-y-4 rounded-[24px] p-6 text-center"
        >
          <div className="mx-auto flex justify-center">
            <DooduoBlob tone="mint" wink className="h-14 w-14" />
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-bold text-[var(--dooduo-mint-ink)]">
              Verified state preview · Phase 2 complete
            </p>
            <h3 className="font-display text-lg font-extrabold text-[var(--dooduo-ink)]">
              Action confirmed by backend
            </h3>
            <p className="text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
              Success notices appear only after Supabase Auth or a PostgreSQL RPC confirms the
              write—never optimistically before server confirmation.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSelectUiState('empty')}
            className="dooduo-btn-outline inline-flex min-h-[42px] w-full items-center justify-center rounded-full px-4 text-xs font-bold transition-colors cursor-pointer"
          >
            Return to interactive flow
          </button>
        </div>
      );
    }

    return null;
  };

  const renderTabBody = () => {
    const override = renderStateOverride();
    if (override) return override;

    switch (activeTab) {
      case 'home':
        return (
          <div className="space-y-4">
            {/* Board 3 Filter Pill Bar: dark plum active pill */}
            <div
              role="tablist"
              aria-label="Home view switcher"
              className="grid grid-cols-2 gap-1.5 rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] p-1 shadow-[var(--dooduo-card-shadow)]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={homeMode === 'inbox'}
                onClick={() => setHomeMode('inbox')}
                className={`min-h-[38px] rounded-full px-3 text-xs font-bold transition-colors cursor-pointer ${
                  homeMode === 'inbox'
                    ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                    : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
                }`}
              >
                Inbox &amp; Reveal
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={homeMode === 'pairing'}
                onClick={() => setHomeMode('pairing')}
                className={`min-h-[38px] rounded-full px-3 text-xs font-bold transition-colors cursor-pointer ${
                  homeMode === 'pairing'
                    ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                    : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
                }`}
              >
                Auth &amp; Pairing
              </button>
            </div>

            {homeMode === 'inbox' ? (
              <>
                <RecipientInboxPanel
                  reducedMotion={reducedMotion}
                  onQuickReply={(ctx) => {
                    setReplyContext(ctx);
                    onSelectTab('canvas');
                  }}
                />

                {/* Board 3 signature 3-pastel quick action strip wired to existing tabs */}
                <div className="grid grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onSelectTab('canvas')}
                    className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-[20px] bg-[var(--dooduo-blush-soft)] px-2 py-3 text-[var(--dooduo-ink)] transition-transform active:scale-[0.98] cursor-pointer"
                  >
                    <PenTool className="h-4 w-4 text-[var(--dooduo-blush-ink)]" aria-hidden="true" />
                    <span className="text-xs font-bold">Draw</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('memories')}
                    className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-[20px] bg-[var(--dooduo-mint-soft)] px-2 py-3 text-[var(--dooduo-ink)] transition-transform active:scale-[0.98] cursor-pointer"
                  >
                    <Camera className="h-4 w-4 text-[var(--dooduo-mint-ink)]" aria-hidden="true" />
                    <span className="text-xs font-bold">Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('together')}
                    className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-[20px] bg-[var(--dooduo-peach-soft)] px-2 py-3 text-[var(--dooduo-ink)] transition-transform active:scale-[0.98] cursor-pointer"
                  >
                    <Type className="h-4 w-4 text-[var(--dooduo-peach-ink)]" aria-hidden="true" />
                    <span className="text-xs font-bold">Together</span>
                  </button>
                </div>
              </>
            ) : (
              <Phase2FlowController
                forcedScreen={phase2Screen}
                onSelectScreen={setPhase2Screen}
              />
            )}

            <WidgetPreviewCard />
          </div>
        );

      case 'canvas':
        return (
          <DoodleStudioPrototype
            replyTo={replyContext}
            onClearReply={() => setReplyContext(null)}
          />
        );

      case 'memories':
        return <SharedMemoriesPreview />;

      case 'together':
        return (
          <div className="space-y-4">
            {/* Matches Board 8 Together hub streak hero card */}
            <div className="rounded-[24px] bg-gradient-to-br from-[var(--dooduo-blush-soft)] via-[var(--dooduo-surface-cream)] to-[var(--dooduo-lavender-soft)] p-5 shadow-[var(--dooduo-card-shadow)]">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--dooduo-surface)] shadow-xs"
                    aria-hidden="true"
                  >
                    <Flame className="h-5 w-5 text-[#E8643C]" />
                  </span>
                  <div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="font-display text-3xl font-extrabold tabular-nums text-[var(--dooduo-ink)]">
                        0
                      </span>
                      <span className="font-display text-base font-bold text-[var(--dooduo-ink)]">
                        days together
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[var(--dooduo-ink-muted)]">
                      Shared streak · Backend calculated
                    </p>
                  </div>
                </div>
                <DooduoDuoBlobs className="h-10 w-auto shrink-0" />
              </div>

              <p className="mt-3.5 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
                A day counts only when both partners complete a qualifying interaction (sending a
                doodle, answering a prompt, or saving a memory) in your shared timezone. Opening the
                app alone never counts.
              </p>
            </div>

            {/* Matches Board 8 grouped white activity list */}
            <div className="dooduo-card divide-y divide-[var(--dooduo-border)] rounded-[24px] px-4">
              <div className="flex items-center justify-between gap-3 py-4">
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--dooduo-lavender-soft)] text-[var(--dooduo-lavender-ink)]"
                    aria-hidden="true"
                  >
                    <Palette className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-[var(--dooduo-ink)]">
                      Daily drawing prompt
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--dooduo-ink-muted)]">
                      Scheduled for Phase 8 · Includes this-or-that &amp; guess-the-drawing
                      challenges.
                    </p>
                  </div>
                </div>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-[var(--dooduo-ink-muted)]"
                  aria-hidden="true"
                />
              </div>
              <div className="flex items-center justify-between gap-3 py-4">
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--dooduo-peach-soft)] text-[var(--dooduo-peach-ink)]"
                    aria-hidden="true"
                  >
                    <Bell className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-[var(--dooduo-ink)]">Gentle reminders</p>
                    <p className="mt-0.5 text-xs text-[var(--dooduo-ink-muted)]">
                      Streak reminders are currently {streakReminders ? 'enabled' : 'muted'} in Us
                      preferences.
                    </p>
                  </div>
                </div>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-[var(--dooduo-ink-muted)]"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>
        );

      case 'us':
        return (
          <div className="space-y-4">
            {/* Matches Board 9 Us lavender hero banner */}
            <div className="rounded-[24px] bg-[var(--dooduo-lavender-soft)] p-5 text-center shadow-[var(--dooduo-card-shadow)]">
              <div className="mx-auto flex justify-center">
                <DooduoDuoBlobs className="h-12 w-auto" />
              </div>
              <h2 className="mt-2 font-display text-xl font-extrabold text-[var(--dooduo-ink)]">
                Us
              </h2>
              <p className="mt-0.5 text-xs font-medium text-[var(--dooduo-lavender-ink)]">
                Connection &amp; device preferences
              </p>
            </div>

            {/* Matches Board 9 Notification & Theme toggle cards */}
            <div className="dooduo-card divide-y divide-[var(--dooduo-border)] rounded-[24px] px-4">
              <PreferenceToggleRow
                id="pref-dark-mode"
                label="Dark theme"
                description="Warm plum-charcoal dark surfaces with WCAG AA pastel inks."
                checked={theme === 'dark'}
                onChange={onToggleTheme}
                icon={Moon}
                iconBg="var(--dooduo-lavender-soft)"
                iconColor="var(--dooduo-lavender-ink)"
              />
              <PreferenceToggleRow
                id="pref-reduced-motion"
                label="Reduce motion"
                description="Disables reveal transitions and shimmer motion across the app."
                checked={reducedMotion}
                onChange={onToggleReducedMotion}
                icon={Sparkles}
                iconBg="var(--dooduo-blush-soft)"
                iconColor="var(--dooduo-blush-ink)"
              />
              <PreferenceToggleRow
                id="pref-streak-reminders"
                label="Streak reminders"
                description="Optional gentle nudge — disable anytime to avoid pressure."
                checked={streakReminders}
                onChange={onToggleStreakReminders}
                icon={Bell}
                iconBg="var(--dooduo-peach-soft)"
                iconColor="var(--dooduo-peach-ink)"
              />
              <PreferenceToggleRow
                id="pref-lock-privacy"
                label="Hide lock-screen content"
                description="Redacts doodle captions and personal notes on lock-screen pushes."
                checked={hideLockScreenPreview}
                onChange={onToggleHideLockScreenPreview}
                icon={Shield}
                iconBg="var(--dooduo-mint-soft)"
                iconColor="var(--dooduo-mint-ink)"
              />
            </div>

            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setHomeMode('pairing');
                  setPhase2Screen('profile-setup');
                  onSelectTab('home');
                }}
                className="dooduo-btn-outline inline-flex min-h-[42px] flex-1 items-center justify-center rounded-full px-3 text-xs font-bold transition-colors cursor-pointer"
              >
                Edit profile
              </button>
              <button
                type="button"
                onClick={() => {
                  setHomeMode('pairing');
                  setPhase2Screen('connection-settings');
                  onSelectTab('home');
                }}
                className="dooduo-btn-outline inline-flex min-h-[42px] flex-1 items-center justify-center rounded-full px-3 text-xs font-bold transition-colors cursor-pointer"
              >
                Connection settings
              </button>
            </div>

            <div className="dooduo-card rounded-[22px] p-4">
              <div className="flex items-start gap-3">
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--dooduo-surface-muted)] text-[var(--dooduo-ink-muted)]"
                  aria-hidden="true"
                >
                  <Lock className="h-4 w-4" />
                </span>
                <div className="space-y-1 text-xs">
                  <p className="font-bold text-[var(--dooduo-ink)]">
                    Supabase environment ({supabaseBundle.env.appEnv})
                  </p>
                  <p className="leading-relaxed text-[var(--dooduo-ink-muted)]">
                    {supabaseBundle.statusMessage}
                  </p>
                  <button
                    type="button"
                    onClick={onJumpToSetup}
                    className="mt-1 inline-flex min-h-[34px] items-center font-bold text-[var(--dooduo-accent)] hover:underline cursor-pointer"
                  >
                    View local setup &amp; env checklist
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
    }
  };

  return (
    <section aria-label="Dooduo Phase 1 App Shell" className="space-y-4">
      {/* Interactive State Inspector Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-extrabold text-[var(--dooduo-ink)]">
            Phase 6 Memories, Widgets &amp; Studio Shell
          </h1>
          <p className="text-xs text-[var(--dooduo-ink-muted)]">
            Interactive web preview · Native Expo photo compression, Glance, WidgetKit &amp; Skia
            live in /mobile/ &amp; /supabase/
          </p>
        </div>

        <div
          role="group"
          aria-label="Inspect required UI states"
          className="inline-flex items-center gap-1 rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] p-1 shadow-[var(--dooduo-card-shadow)]"
        >
          {(['empty', 'loading', 'offline', 'error', 'success'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => onSelectUiState(st)}
              aria-pressed={uiState === st}
              className={`min-h-[32px] rounded-full px-2.5 text-xs font-bold capitalize transition-colors whitespace-nowrap cursor-pointer ${
                uiState === st
                  ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                  : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Reference Phone-Style Warm Cream App Surface Frame */}
      <div className="flex flex-col overflow-hidden rounded-[34px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] shadow-[var(--dooduo-frame-shadow)]">
        {/* Cozy Mobile Top Header inside App Shell (matches Board 3) */}
        <div className="flex items-center justify-between border-b border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] px-5 py-3.5">
          <div className="flex items-center gap-2.5 text-[var(--dooduo-ink)]">
            <DooduoBlob tone="blush" className="h-7 w-7 shrink-0" />
            <div>
              <span className="block font-display text-base font-extrabold leading-tight">
                dooduo
              </span>
              <span className="block text-[11px] font-medium capitalize text-[var(--dooduo-ink-muted)]">
                {activeTab} · {uiState}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] text-[var(--dooduo-ink-muted)]"
              aria-hidden="true"
            >
              <Users className="h-3.5 w-3.5" />
            </span>
            <DooduoBlob tone="lavender" wink className="h-8 w-8 shrink-0" />
          </div>
        </div>

        {/* Scrollable Content Region */}
        <div className="min-h-[420px] flex-1 p-4 sm:p-5">{renderTabBody()}</div>

        {/* Desktop/Tablet In-Frame 5-Tab Bottom Navigation Bar (matches Boards 3-9) */}
        <nav
          aria-label="Dooduo mobile bottom navigation"
          className="hidden lg:grid grid-cols-5 border-t border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] px-2 py-2"
        >
          {DOODUO_NAV_TABS.map((tab) => {
            const Icon = TAB_ICONS[tab.id];
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl px-1 py-1 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[var(--dooduo-accent)]'
                    : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
                }`}
              >
                <span
                  className={`inline-flex items-center justify-center rounded-full px-3 py-1 transition-colors ${
                    isActive ? 'bg-[var(--dooduo-blush-soft)]' : ''
                  }`}
                >
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <span className="text-[10px] font-bold leading-none whitespace-nowrap">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </nav>
      </div>
    </section>
  );
}

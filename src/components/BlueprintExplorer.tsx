import React, { useState } from 'react';
import { Check, Copy, Database, Layers, Map, Terminal } from 'lucide-react';
import {
  IMPLEMENTATION_ROADMAP,
  SCHEMA_ENTITIES,
  type SchemaEntitySpec,
} from '../shared/data/blueprintData';
import {
  DOODUO_MOTION,
  DOODUO_THEMES,
  DOODUO_TYPOGRAPHY,
  type ThemeMode,
} from '../shared/theme/tokens';
import type { BlueprintSectionId } from './TopBar';

interface BlueprintExplorerProps {
  activeSection: BlueprintSectionId;
  onSelectSection: (section: BlueprintSectionId) => void;
  theme: ThemeMode;
  reducedMotion: boolean;
}

const SCHEMA_GROUPS: Array<'All' | SchemaEntitySpec['group']> = [
  'All',
  'Identity & Pairing',
  'Doodle Studio',
  'Memories & Media',
  'Together & Streaks',
  'Delivery & Widgets',
];

const LOCAL_COMMANDS = [
  {
    id: 'supabase',
    title: '1. Apply PostgreSQL Schema & RLS to Supabase',
    command: 'supabase link --project-ref YOUR_PROJECT_REF && supabase db push',
  },
  {
    id: 'expo-prebuild',
    title: '2. Install & Prebuild Native Expo Development Client',
    command: 'cd mobile && npm install && npx expo prebuild',
  },
  {
    id: 'eas-dev',
    title: '3. Build Native iOS & Android Dev Clients via EAS',
    command: 'eas build --profile development --platform all',
  },
];

export function BlueprintExplorer({
  activeSection,
  onSelectSection,
  theme,
  reducedMotion,
}: BlueprintExplorerProps) {
  const [schemaGroup, setSchemaGroup] = useState<'All' | SchemaEntitySpec['group']>('All');
  const [selectedEntityName, setSelectedEntityName] = useState<string>(SCHEMA_ENTITIES[0]!.name);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredEntities =
    schemaGroup === 'All'
      ? SCHEMA_ENTITIES
      : SCHEMA_ENTITIES.filter((e) => e.group === schemaGroup);

  const activeEntity =
    filteredEntities.find((e) => e.name === selectedEntityName) ?? filteredEntities[0]!;

  const palette = DOODUO_THEMES[theme];

  const handleCopyCommand = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      setCopiedId(id);
    }
  };

  return (
    <section aria-label="Phase 1 Engineering Blueprint" className="space-y-5">
      {/* Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Blueprint documentation views"
          className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] p-1 shadow-[var(--dooduo-card-shadow)]"
        >
          {(
            [
              { id: 'schema', label: 'Schema & RLS', icon: Database },
              { id: 'tokens', label: 'Design System', icon: Layers },
              { id: 'roadmap', label: 'Roadmap', icon: Map },
              { id: 'setup', label: 'Native Setup', icon: Terminal },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectSection(item.id)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                    : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Blueprint Card */}
      <div className="dooduo-card rounded-[32px] p-5 sm:p-7">
        {activeSection === 'schema' && (
          <div className="space-y-6">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-[var(--dooduo-ink-muted)]">
                PostgreSQL 15+ · 21 normalized tables · Strict Supabase RLS &amp; Phase 2 pairing RPCs
              </p>
              <h2 className="font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
                Database Schema &amp; Row Level Security
              </h2>
            </div>

            {/* Category filter bar */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter schema tables by domain">
              {SCHEMA_GROUPS.map((grp) => (
                <button
                  key={grp}
                  type="button"
                  onClick={() => {
                    setSchemaGroup(grp);
                    const nextFirst =
                      grp === 'All'
                        ? SCHEMA_ENTITIES[0]
                        : SCHEMA_ENTITIES.find((e) => e.group === grp);
                    if (nextFirst) setSelectedEntityName(nextFirst.name);
                  }}
                  aria-pressed={schemaGroup === grp}
                  className={`min-h-[34px] rounded-full px-3.5 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                    schemaGroup === grp
                      ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                      : 'border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
                  }`}
                >
                  {grp}
                </button>
              ))}
            </div>

            <div className="grid items-start gap-5 md:grid-cols-12">
              {/* Entity list */}
              <div
                className="max-h-[460px] space-y-1.5 overflow-y-auto pr-1 md:col-span-5"
                role="listbox"
                aria-label="Database tables"
              >
                {filteredEntities.map((entity) => {
                  const selected = entity.name === activeEntity.name;
                  return (
                    <button
                      key={entity.name}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => setSelectedEntityName(entity.name)}
                      className={`flex min-h-[44px] w-full flex-col justify-center rounded-2xl px-3.5 py-2 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[var(--dooduo-blush-soft)] text-[var(--dooduo-ink)]'
                          : 'hover:bg-[var(--dooduo-surface-muted)] text-[var(--dooduo-ink-muted)]'
                      }`}
                    >
                      <span className="font-mono text-xs font-semibold text-[var(--dooduo-ink)]">
                        {entity.name}
                      </span>
                      <span className="mt-0.5 text-[11px] text-[var(--dooduo-ink-muted)]">
                        {entity.group}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Entity detail */}
              <div className="space-y-4 rounded-[24px] border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] p-5 md:col-span-7">
                <div>
                  <p className="text-xs font-medium text-[var(--dooduo-ink-muted)]">
                    {activeEntity.group}
                  </p>
                  <h3 className="mt-0.5 font-mono text-base font-semibold text-[var(--dooduo-ink)]">
                    public.{activeEntity.name}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--dooduo-ink-muted)]">
                    {activeEntity.summary}
                  </p>
                </div>

                <div className="space-y-1.5 border-t border-[var(--dooduo-border)] pt-3.5">
                  <h4 className="text-xs font-bold text-[var(--dooduo-ink)]">Key columns</h4>
                  <ul className="space-y-1 font-mono text-xs text-[var(--dooduo-ink-muted)]">
                    {activeEntity.keyColumns.map((col) => (
                      <li key={col}>{col}</li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1.5 border-t border-[var(--dooduo-border)] pt-3.5">
                  <h4 className="text-xs font-bold text-[var(--dooduo-ink)]">Database constraints</h4>
                  <ul className="space-y-1 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
                    {activeEntity.constraints.map((c) => (
                      <li key={c}>· {c}</li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1.5 border-t border-[var(--dooduo-border)] pt-3.5">
                  <h4 className="text-xs font-bold text-[var(--dooduo-mint-ink)]">
                    Supabase RLS policy
                  </h4>
                  <p className="text-xs leading-relaxed text-[var(--dooduo-ink)]">
                    {activeEntity.rlsRule}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeSection === 'tokens' && (
          <div className="space-y-7">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-[var(--dooduo-ink-muted)]">
                Active palette · {theme === 'light' ? 'Light theme' : 'Dark theme'} · Motion:{' '}
                {reducedMotion ? 'Reduced (0ms)' : `${DOODUO_MOTION.standardMs}ms standard`}
              </p>
              <h2 className="font-display text-2xl font-extrabold text-[var(--dooduo-ink)]">
                Dooduo Design System Tokens
              </h2>
            </div>

            {/* Pastel Swatch Grid */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-[var(--dooduo-ink)]">
                Signature Pastel Accents (WCAG AA Foreground Pairs)
              </h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {Object.entries(palette.pastels).map(([key, swatch]) => (
                  <div
                    key={key}
                    className="rounded-[20px] border border-[var(--dooduo-border)] p-3.5"
                    style={{ backgroundColor: swatch.soft }}
                  >
                    <p className="text-sm font-bold" style={{ color: swatch.ink }}>
                      {swatch.label}
                    </p>
                    <p className="mt-2 font-mono text-[11px] tabular-nums" style={{ color: swatch.ink }}>
                      {swatch.soft}
                    </p>
                    <p className="font-mono text-[11px] tabular-nums opacity-80" style={{ color: swatch.ink }}>
                      Ink {swatch.ink}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Type Scale */}
            <div className="space-y-3 border-t border-[var(--dooduo-border)] pt-5">
              <h3 className="text-sm font-bold text-[var(--dooduo-ink)]">
                Typography Scale ({DOODUO_TYPOGRAPHY.displayFamily} + {DOODUO_TYPOGRAPHY.bodyFamily})
              </h3>
              <div className="divide-y divide-[var(--dooduo-border)]">
                {DOODUO_TYPOGRAPHY.scale.map((row) => (
                  <div key={row.role} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between">
                    <div className="text-xs text-[var(--dooduo-ink-muted)]">
                      <span className="font-bold text-[var(--dooduo-ink)]">{row.role}</span> ·{' '}
                      {row.family} · <span className="tabular-nums">{row.size}</span>
                    </div>
                    <p
                      className={`text-[var(--dooduo-ink)] ${
                        row.family === 'Nunito'
                          ? 'font-display text-lg font-extrabold'
                          : row.family === 'JetBrains Mono'
                          ? 'font-mono text-xs font-semibold tabular-nums'
                          : 'text-sm'
                      }`}
                    >
                      {row.sample}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeSection === 'roadmap' && (
          <div className="space-y-6">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-[var(--dooduo-ink-muted)]">
                Phased delivery · Phases 1–5 completed · Phase 6 Shared Memories up next
              </p>
              <h2 className="font-display text-2xl font-medium text-[var(--dooduo-ink)]">
                9-Phase Implementation Checklist
              </h2>
            </div>

            <div className="divide-y divide-[var(--dooduo-border)]">
              {IMPLEMENTATION_ROADMAP.map((item) => (
                <div key={item.phase} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--dooduo-ink)]">
                      <span className="tabular-nums">0{item.phase}.</span> {item.title}
                    </h3>
                    <span className="text-xs font-medium text-[var(--dooduo-ink-muted)]">
                      {item.priority} ·{' '}
                      <span
                        className={
                          item.status === 'completed'
                            ? 'text-[var(--dooduo-mint-ink)]'
                            : item.status === 'next'
                            ? 'text-[var(--dooduo-accent)]'
                            : ''
                        }
                      >
                        {item.status === 'completed'
                          ? `Completed in Phase ${item.phase}`
                          : item.status === 'next'
                          ? 'Up next'
                          : 'Planned'}
                      </span>
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
                    {item.deliverables.map((d) => (
                      <li key={d}>· {d}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeSection === 'setup' && (
          <div className="space-y-6">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-[var(--dooduo-ink-muted)]">
                Honest runtime assessment · Local VS Code + Expo Dev Builds required for native mobile
              </p>
              <h2 className="font-display text-2xl font-medium text-[var(--dooduo-ink)]">
                Environment Feasibility & Native Workflow
              </h2>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl bg-[var(--dooduo-mint-soft)] p-4">
                <h3 className="text-sm font-semibold text-[var(--dooduo-ink)]">
                  Verified in AI Studio Container
                </h3>
                <ul className="mt-2 space-y-1 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
                  <li>· Shared TypeScript types, tokens & domain rule unit tests</li>
                  <li>· Normalized PostgreSQL schema & Supabase RLS SQL migrations</li>
                  <li>· Expo config, EAS profiles & Expo Router tab structure</li>
                  <li>· Interactive Phase 1 design system, theme & UI state workbench</li>
                </ul>
              </div>
              <div className="rounded-2xl bg-[var(--dooduo-peach-soft)] p-4">
                <h3 className="text-sm font-semibold text-[var(--dooduo-ink)]">
                  Requires Local IDE / EAS Build
                </h3>
                <ul className="mt-2 space-y-1 text-xs leading-relaxed text-[var(--dooduo-ink-muted)]">
                  <li>· iOS Swift / WidgetKit extensions & App Groups (macOS + Xcode 16)</li>
                  <li>· Android Kotlin / Jetpack Glance widgets (Android SDK + JDK 17)</li>
                  <li>· Native Skia GPU canvas & Expo dev-client simulator binaries</li>
                  <li>· Live FCM (Android) & APNs (iOS) push certificate delivery</li>
                </ul>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[var(--dooduo-ink)]">
                Local Setup Commands
              </h3>
              {LOCAL_COMMANDS.map((cmd) => (
                <div
                  key={cmd.id}
                  className="rounded-2xl border border-[var(--dooduo-border)] bg-[var(--dooduo-canvas)] p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--dooduo-ink)]">{cmd.title}</span>
                    <button
                      type="button"
                      onClick={() => handleCopyCommand(cmd.id, cmd.command)}
                      aria-label={`Copy command: ${cmd.title}`}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--dooduo-ink-muted)] transition-colors hover:bg-[var(--dooduo-surface-muted)] hover:text-[var(--dooduo-ink)] cursor-pointer"
                    >
                      {copiedId === cmd.id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[var(--dooduo-mint-ink)]" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="mt-2 overflow-x-auto font-mono text-xs text-[var(--dooduo-ink-muted)]">
                    <code>{cmd.command}</code>
                  </pre>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

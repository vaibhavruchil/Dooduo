import React from 'react';
import { Moon, Sun } from 'lucide-react';
import type { ThemeMode } from '../shared/theme/tokens';

export type BlueprintSectionId = 'schema' | 'tokens' | 'roadmap' | 'setup';

interface TopBarProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  activeSection: 'shell' | BlueprintSectionId;
  onSelectSection: (section: 'shell' | BlueprintSectionId) => void;
}

const NAV_LINKS: Array<{ id: 'shell' | BlueprintSectionId; label: string }> = [
  { id: 'shell', label: 'App Shell' },
  { id: 'schema', label: 'Schema & RLS' },
  { id: 'tokens', label: 'Design System' },
  { id: 'roadmap', label: 'Roadmap' },
];

export function TopBar({
  theme,
  onToggleTheme,
  activeSection,
  onSelectSection,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--dooduo-border)] bg-[var(--dooduo-stage)]/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Single-element rounded display brand wordmark */}
        <button
          type="button"
          onClick={() => onSelectSection('shell')}
          className="font-display text-2xl font-extrabold tracking-tight text-[var(--dooduo-ink)] whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Dooduo home"
        >
          dooduo
        </button>

        {/* Zone 2: 4 concise single-line navigation links */}
        <nav
          aria-label="Primary workbench navigation"
          className="hidden md:flex items-center gap-7"
        >
          {NAV_LINKS.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`relative py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'text-[var(--dooduo-ink)]'
                    : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[3px] rounded-full bg-[var(--dooduo-accent)]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary contextual action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
            className="dooduo-btn-primary inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {theme === 'light' ? (
              <>
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Dark Theme</span>
              </>
            ) : (
              <>
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Light Theme</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}

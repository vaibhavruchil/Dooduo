import React, { useEffect, useState } from 'react';
import { HeartHandshake, Home, Images, PenTool, Sparkles } from 'lucide-react';
import { DOODUO_NAV_TABS, type NavTabId, type ThemeMode } from './shared/theme/tokens';
import { TopBar, type BlueprintSectionId } from './components/TopBar';
import { MobileAppShell, type PreviewUiState } from './components/MobileAppShell';
import { BlueprintExplorer } from './components/BlueprintExplorer';

const TAB_ICONS: Record<NavTabId, React.ComponentType<{ className?: string }>> = {
  home: Home,
  canvas: PenTool,
  memories: Images,
  together: Sparkles,
  us: HeartHandshake,
};

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const val = window.localStorage.getItem(key);
    if (val === 'true') return true;
    if (val === 'false') return false;
  } catch {
    // Ignore storage restriction in private iframes
  }
  return fallback;
}

function readInitialTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem('dooduo.theme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore storage restriction
  }
  return 'light';
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    readStoredBoolean('dooduo.reducedMotion', false)
  );
  const [streakReminders, setStreakReminders] = useState<boolean>(() =>
    readStoredBoolean('dooduo.streakReminders', true)
  );
  const [hideLockScreenPreview, setHideLockScreenPreview] = useState<boolean>(() =>
    readStoredBoolean('dooduo.hideLockScreenPreview', true)
  );

  const [activeTab, setActiveTab] = useState<NavTabId>('home');
  const [uiState, setUiState] = useState<PreviewUiState>('empty');
  const [blueprintSection, setBlueprintSection] = useState<BlueprintSectionId>('schema');
  const [mobilePane, setMobilePane] = useState<'shell' | 'blueprint'>('shell');
  const [topSection, setTopSection] = useState<'shell' | BlueprintSectionId>('shell');

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('dooduo.theme', theme);
    } catch {
      // Ignore storage restriction
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute(
      'data-reduced-motion',
      reducedMotion ? 'true' : 'false'
    );
    try {
      window.localStorage.setItem('dooduo.reducedMotion', String(reducedMotion));
    } catch {
      // Ignore storage restriction
    }
  }, [reducedMotion]);

  const toggleTheme = () => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  const toggleReducedMotion = () => setReducedMotion((prev) => !prev);
  const toggleStreakReminders = () => {
    setStreakReminders((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('dooduo.streakReminders', String(next));
      } catch {
        // Ignore storage restriction
      }
      return next;
    });
  };
  const toggleHideLockScreenPreview = () => {
    setHideLockScreenPreview((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('dooduo.hideLockScreenPreview', String(next));
      } catch {
        // Ignore storage restriction
      }
      return next;
    });
  };

  const handleSelectTopSection = (section: 'shell' | BlueprintSectionId) => {
    setTopSection(section);
    if (section === 'shell') {
      setMobilePane('shell');
    } else {
      setBlueprintSection(section);
      setMobilePane('blueprint');
    }
  };

  const handleJumpToSetup = () => {
    setBlueprintSection('setup');
    setTopSection('setup');
    setMobilePane('blueprint');
  };

  return (
    <div className="min-h-screen bg-[var(--dooduo-stage)] text-[var(--dooduo-ink)] transition-colors duration-200">
      <TopBar
        theme={theme}
        onToggleTheme={toggleTheme}
        activeSection={topSection}
        onSelectSection={handleSelectTopSection}
      />

      <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pb-12 lg:pt-8">
        {/* Mobile Workspace Switcher (< 1024px) */}
        <div className="mb-5 flex items-center justify-between gap-3 lg:hidden">
          <div
            role="tablist"
            aria-label="Mobile view switcher"
            className="grid w-full grid-cols-2 gap-1.5 rounded-full border border-[var(--dooduo-border)] bg-[var(--dooduo-surface)] p-1 shadow-[var(--dooduo-card-shadow)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobilePane === 'shell'}
              onClick={() => setMobilePane('shell')}
              className={`min-h-[40px] rounded-full text-xs font-bold transition-colors cursor-pointer ${
                mobilePane === 'shell'
                  ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                  : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
              }`}
            >
              App Shell
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobilePane === 'blueprint'}
              onClick={() => setMobilePane('blueprint')}
              className={`min-h-[40px] rounded-full text-xs font-bold transition-colors cursor-pointer ${
                mobilePane === 'blueprint'
                  ? 'bg-[var(--dooduo-ink)] text-[var(--dooduo-surface)]'
                  : 'text-[var(--dooduo-ink-muted)] hover:text-[var(--dooduo-ink)]'
              }`}
            >
              Phase 1 Blueprint
            </button>
          </div>
        </div>

        {/* Balanced 12-column Desktop Grid (1440px native presence) */}
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          <div className={`${mobilePane === 'shell' ? 'block' : 'hidden'} lg:col-span-5 lg:block`}>
            <MobileAppShell
              activeTab={activeTab}
              onSelectTab={(tab) => {
                setActiveTab(tab);
                setMobilePane('shell');
              }}
              uiState={uiState}
              onSelectUiState={setUiState}
              theme={theme}
              onToggleTheme={toggleTheme}
              reducedMotion={reducedMotion}
              onToggleReducedMotion={toggleReducedMotion}
              streakReminders={streakReminders}
              onToggleStreakReminders={toggleStreakReminders}
              hideLockScreenPreview={hideLockScreenPreview}
              onToggleHideLockScreenPreview={toggleHideLockScreenPreview}
              onJumpToSetup={handleJumpToSetup}
            />
          </div>

          <div className={`${mobilePane === 'blueprint' ? 'block' : 'hidden'} lg:col-span-7 lg:block`}>
            <BlueprintExplorer
              activeSection={blueprintSection}
              onSelectSection={(sec) => {
                setBlueprintSection(sec);
                setTopSection(sec);
              }}
              theme={theme}
              reducedMotion={reducedMotion}
            />
          </div>
        </div>
      </main>

      {/* Fixed Mobile 5-Tab Bottom Navigation Bar (<= 15% mobile viewport height with compact top bar) */}
      <nav
        aria-label="Mobile bottom tabs"
        className="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-5 border-t border-[var(--dooduo-border)] bg-[var(--dooduo-surface)]/95 px-2 backdrop-blur-md lg:hidden"
      >
        {DOODUO_NAV_TABS.map((tab) => {
          const Icon = TAB_ICONS[tab.id];
          const isActive = activeTab === tab.id && mobilePane === 'shell';
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setMobilePane('shell');
                setTopSection('shell');
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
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
  );
}

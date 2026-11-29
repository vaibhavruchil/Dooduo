export type ThemeMode = 'light' | 'dark';

export type NavTabId = 'home' | 'canvas' | 'memories' | 'together' | 'us';

export interface ThemePalette {
  canvas: string;
  surface: string;
  surfaceMuted: string;
  surfaceCream: string;
  ink: string;
  inkMuted: string;
  border: string;
  accent: string;
  accentHover: string;
  pastels: {
    blush: { soft: string; ink: string; label: string };
    lavender: { soft: string; ink: string; label: string };
    cream: { soft: string; ink: string; label: string };
    mint: { soft: string; ink: string; label: string };
    peach: { soft: string; ink: string; label: string };
  };
}

export const DOODUO_THEMES: Record<ThemeMode, ThemePalette> = {
  light: {
    canvas: '#FFF9F2',
    surface: '#FFFFFF',
    surfaceMuted: '#F5EEE6',
    surfaceCream: '#FDF4E8',
    ink: '#2B2336',
    inkMuted: '#756B84',
    border: '#EFE5DC',
    accent: '#CF3B64',
    accentHover: '#B82F56',
    pastels: {
      blush: { soft: '#FCE3EC', ink: '#B02E54', label: 'Blush' },
      lavender: { soft: '#EAE5FC', ink: '#513F96', label: 'Lavender' },
      cream: { soft: '#FDF4E8', ink: '#6B5843', label: 'Cream' },
      mint: { soft: '#DCF4E6', ink: '#1D6B47', label: 'Mint' },
      peach: { soft: '#FEF0C4', ink: '#82530D', label: 'Butter' },
    },
  },
  dark: {
    canvas: '#1B1724',
    surface: '#262132',
    surfaceMuted: '#322C42',
    surfaceCream: '#2F273D',
    ink: '#F8F4FC',
    inkMuted: '#ABA1BD',
    border: 'rgba(248, 244, 252, 0.1)',
    accent: '#D4446D',
    accentHover: '#E2567E',
    pastels: {
      blush: { soft: '#432434', ink: '#FBC3D5', label: 'Blush' },
      lavender: { soft: '#31294A', ink: '#DAD1FA', label: 'Lavender' },
      cream: { soft: '#2F273D', ink: '#EBDCC8', label: 'Plum' },
      mint: { soft: '#1F3930', ink: '#ADE6CA', label: 'Mint' },
      peach: { soft: '#40331E', ink: '#FCE099', label: 'Butter' },
    },
  },
};

export const DOODUO_TYPOGRAPHY = {
  displayFamily: 'Nunito',
  bodyFamily: 'Plus Jakarta Sans',
  monoFamily: 'JetBrains Mono',
  scale: [
    { role: 'Brand & Greeting', family: 'Nunito', size: '28px', weight: '800', sample: 'A little space for two.' },
    { role: 'Section Heading', family: 'Nunito', size: '20px', weight: '700', sample: 'Your space for two' },
    { role: 'Body Copy', family: 'Plus Jakarta Sans', size: '15px', weight: '400', sample: 'Private doodles, notes, and shared memories kept between two people.' },
    { role: 'Metadata & Labels', family: 'Plus Jakarta Sans', size: '12px', weight: '500', sample: 'Shared canvas · Saved locally · 18-day streak' },
    { role: 'Pairing Code / SQL', family: 'JetBrains Mono', size: '13px', weight: '600', sample: 'DUO · 7K4Q' },
  ],
} as const;

export const DOODUO_MOTION = {
  standardMs: 180,
  revealMs: 420,
  reducedMs: 0,
  easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
} as const;

export interface NavTabDefinition {
  id: NavTabId;
  label: string;
  phaseTarget: string;
  summary: string;
  accentKey: keyof ThemePalette['pastels'];
}

export const DOODUO_NAV_TABS: readonly NavTabDefinition[] = [
  {
    id: 'home',
    label: 'Home',
    phaseTarget: 'Phase 2 & 4',
    summary: 'Partner header, latest doodle reveal, widget sync preview, and quick create.',
    accentKey: 'blush',
  },
  {
    id: 'canvas',
    label: 'Canvas',
    phaseTarget: 'Phase 3',
    summary: 'Shared and private Skia drawing canvases, brush tools, drafts, and send queue.',
    accentKey: 'peach',
  },
  {
    id: 'memories',
    label: 'Memories',
    phaseTarget: 'Phase 6',
    summary: 'Shared timeline, saved doodles, photos, albums, important dates, and 30-day trash.',
    accentKey: 'mint',
  },
  {
    id: 'together',
    label: 'Together',
    phaseTarget: 'Phase 8',
    summary: 'Backend-computed shared streak, daily drawing prompts, and playful challenges.',
    accentKey: 'lavender',
  },
  {
    id: 'us',
    label: 'Us',
    phaseTarget: 'Phase 1 & 2',
    summary: 'Connection settings, profile, notifications, lock-screen privacy, and theme.',
    accentKey: 'cream',
  },
] as const;

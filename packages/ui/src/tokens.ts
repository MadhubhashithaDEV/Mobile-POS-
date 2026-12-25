/**
 * Design system tokens tailored for a high-trust commercial Sri Lankan mobile POS.
 * Follows accessibility contrast >= 4.5:1 for normal text in both light and dark modes,
 * 4/8dp spacing rhythm, and >= 48dp minimum touch targets for rapid cashier use.
 */

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  primary: string;
  primaryPressed: string;
  onPrimary: string;
  success: string;
  onSuccess: string;
  warning: string;
  onWarning: string;
  danger: string;
  onDanger: string;
  offlineBadgeBg: string;
  offlineBadgeText: string;
  scrim: string;
}

export const LIGHT_THEME: ThemeColors = {
  background: '#F4F6F9',
  surface: '#FFFFFF',
  surfaceElevated: '#FFFFFF',
  border: '#D5DCE4',
  textPrimary: '#0F172A',
  textSecondary: '#475569',
  primary: '#0F5132', // High-contrast emerald-slate suited for commerce/finance
  primaryPressed: '#0A3B24',
  onPrimary: '#FFFFFF',
  success: '#166534',
  onSuccess: '#FFFFFF',
  warning: '#92400E',
  onWarning: '#FFFFFF',
  danger: '#991B1B',
  onDanger: '#FFFFFF',
  offlineBadgeBg: '#FEF3C7',
  offlineBadgeText: '#78350F',
  scrim: 'rgba(15, 23, 42, 0.55)',
};

export const DARK_THEME: ThemeColors = {
  background: '#0B1220',
  surface: '#111C2E',
  surfaceElevated: '#17253B',
  border: '#2B3B55',
  textPrimary: '#F1F5F9',
  textSecondary: '#CBD5E1',
  primary: '#22C55E',
  primaryPressed: '#16A34A',
  onPrimary: '#052E16',
  success: '#4ADE80',
  onSuccess: '#052E16',
  warning: '#FBBF24',
  onWarning: '#451A03',
  danger: '#F87171',
  onDanger: '#450A0A',
  offlineBadgeBg: '#451A03',
  offlineBadgeText: '#FDE68A',
  scrim: 'rgba(2, 6, 23, 0.72)',
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const RADII = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  full: 9999,
} as const;

export const TYPOGRAPHY = {
  /** Font families supporting Latin + Sinhala + Tamil script metrics cleanly. */
  fonts: {
    en: 'System',
    si: 'NotoSansSinhala',
    ta: 'NotoSansTamil',
  },
  size: {
    xs: 12,
    sm: 14,
    md: 16,
    lg: 18,
    xl: 22,
    xxl: 28,
    totalDisplay: 34,
  },
  weight: {
    regular: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
  },
} as const;

export const TOUCH_TARGET = {
  iosMinPt: 44,
  androidMinDp: 48,
  posPrimaryButtonHeight: 56,
  posNumpadButtonHeight: 60,
} as const;

export const ICON_SIZE = {
  sm: 18,
  md: 24,
  lg: 32,
} as const;

export function getThemeColors(mode: 'light' | 'dark'): ThemeColors {
  return mode === 'dark' ? DARK_THEME : LIGHT_THEME;
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** Computes WCAG 2.1 contrast ratio (1..21) between two `#RRGGBB` colors. */
export function wcagContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

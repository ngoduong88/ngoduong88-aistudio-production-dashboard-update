import React from 'react';

export interface SimpleThemePrefs {
  accentColor: string;
  fontColor: string;
}

export const SIMPLE_THEME_STORAGE_KEY = 'fih_simple_theme_prefs';

export const DEFAULT_SIMPLE_THEME: SimpleThemePrefs = {
  accentColor: '#2563eb',
  fontColor: '#0f172a',
};

export const ACCENT_COLOR_PRESETS: Array<{ name: string; value: string }> = [
  { name: 'Blue', value: '#2563eb' },
  { name: 'Indigo', value: '#4f46e5' },
  { name: 'Emerald', value: '#059669' },
  { name: 'Teal', value: '#0d9488' },
  { name: 'Violet', value: '#7c3aed' },
  { name: 'Rose', value: '#e11d48' },
  { name: 'Amber', value: '#d97706' },
  { name: 'Slate', value: '#334155' },
];

export const FONT_COLOR_PRESETS: Array<{ name: string; value: string }> = [
  { name: 'Slate', value: '#0f172a' },
  { name: 'Navy', value: '#172554' },
  { name: 'Charcoal', value: '#1f2937' },
  { name: 'Steel', value: '#334155' },
  { name: 'Warm Ink', value: '#292524' },
  { name: 'Forest', value: '#14532d' },
  { name: 'Indigo', value: '#1e1b4b' },
  { name: 'Plum', value: '#3b0764' },
];

function isValidHex(color: unknown): color is string {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color);
}

export function loadSimpleThemePrefs(): SimpleThemePrefs {
  if (typeof window === 'undefined') return DEFAULT_SIMPLE_THEME;
  try {
    const raw = localStorage.getItem(SIMPLE_THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_SIMPLE_THEME;
    const parsed = JSON.parse(raw);
    return {
      accentColor: isValidHex(parsed?.accentColor)
        ? parsed.accentColor
        : DEFAULT_SIMPLE_THEME.accentColor,
      fontColor: isValidHex(parsed?.fontColor)
        ? parsed.fontColor
        : DEFAULT_SIMPLE_THEME.fontColor,
    };
  } catch {
    return DEFAULT_SIMPLE_THEME;
  }
}

export function saveSimpleThemePrefs(prefs: SimpleThemePrefs): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SIMPLE_THEME_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function computeSimpleThemeCssVars(prefs: SimpleThemePrefs): React.CSSProperties {
  const accent = isValidHex(prefs.accentColor)
    ? prefs.accentColor
    : DEFAULT_SIMPLE_THEME.accentColor;
  const font = isValidHex(prefs.fontColor)
    ? prefs.fontColor
    : DEFAULT_SIMPLE_THEME.fontColor;

  return {
    ['--simple-accent' as string]: accent,
    ['--simple-accent-soft' as string]: hexToRgba(accent, 0.1),
    ['--simple-accent-soft-strong' as string]: hexToRgba(accent, 0.16),
    ['--simple-accent-border' as string]: hexToRgba(accent, 0.34),
    ['--simple-accent-glow' as string]: hexToRgba(accent, 0.25),
    ['--simple-text' as string]: font,
    ['--simple-text-muted' as string]: `color-mix(in srgb, ${font} 68%, #64748b)`,
    ['--simple-text-subtle' as string]: `color-mix(in srgb, ${font} 50%, #94a3b8)`,
  };
}

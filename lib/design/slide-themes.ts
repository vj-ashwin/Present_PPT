import type { SlideTheme } from "@/lib/validation/theme-schema";

export const CUSTOM_SLIDE_THEME_ID = "custom";
export const DEFAULT_SLIDE_THEME_ID = "academic-classic";

/**
 * Four restrained academic themes. Each one changes palette, typography, and
 * the header treatment while keeping the fixed 16:9 layout legible in print
 * and on a projector.
 */
export const BUILTIN_SLIDE_THEMES: SlideTheme[] = [
  {
    id: "academic-classic",
    name: "Academic Classic",
    source: "builtin",
    background: "#fbf8f1",
    surface: "#f2ebdd",
    primary: "#1f3a5f",
    accent: "#a67c2e",
    text: "#1f2937",
    muted: "#5f6672",
    headingFont: 'Georgia, "Times New Roman", serif',
    bodyFont:
      '"Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif',
    headerStyle: "bar",
  },
  {
    id: "modern-slate",
    name: "Modern Slate",
    source: "builtin",
    background: "#f8fafc",
    surface: "#e9eef4",
    primary: "#1f2937",
    accent: "#0f766e",
    text: "#1f2937",
    muted: "#5b6472",
    headingFont:
      '"Segoe UI Semibold", "Segoe UI", -apple-system, "Helvetica Neue", Arial, sans-serif',
    bodyFont:
      '"Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif',
    headerStyle: "side",
  },
  {
    id: "clean-minimal",
    name: "Clean Minimal",
    source: "builtin",
    background: "#ffffff",
    surface: "#f3f4f6",
    primary: "#111827",
    accent: "#2563eb",
    text: "#1f2937",
    muted: "#6b7280",
    headingFont: '"Helvetica Neue", Arial, sans-serif',
    bodyFont: '"Helvetica Neue", Arial, sans-serif',
    headerStyle: "rule",
  },
  {
    id: "warm-lecture",
    name: "Warm Lecture",
    source: "builtin",
    background: "#fff8ee",
    surface: "#f7e7d4",
    primary: "#7c2d12",
    accent: "#b45309",
    text: "#3b2a20",
    muted: "#7a6255",
    headingFont: 'Cambria, Georgia, "Times New Roman", serif',
    bodyFont:
      '"Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif',
    headerStyle: "bar",
  },
];

export function findBuiltinTheme(
  themeId: string | null | undefined,
): SlideTheme | null {
  if (!themeId) return null;
  return BUILTIN_SLIDE_THEMES.find((theme) => theme.id === themeId) ?? null;
}

/**
 * Resolves a persisted project theme selection. Missing or stale IDs fall back
 * to Academic Classic so a project is never left without a renderable theme.
 */
export function resolveSlideTheme(
  themeId: string | null | undefined,
  customTheme: SlideTheme | null | undefined,
): SlideTheme {
  if (themeId === CUSTOM_SLIDE_THEME_ID && customTheme) {
    return customTheme;
  }

  return (
    findBuiltinTheme(themeId) ??
    findBuiltinTheme(DEFAULT_SLIDE_THEME_ID) ??
    BUILTIN_SLIDE_THEMES[0]!
  );
}

/** Theme options for the selector, including an imported custom theme. */
export function availableSlideThemes(
  customTheme: SlideTheme | null | undefined,
): SlideTheme[] {
  return customTheme
    ? [...BUILTIN_SLIDE_THEMES, customTheme]
    : [...BUILTIN_SLIDE_THEMES];
}

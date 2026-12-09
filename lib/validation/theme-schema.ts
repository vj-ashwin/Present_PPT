import { z } from "zod";

/**
 * Colors are stored as lowercase `#rrggbb` strings so the same values can be
 * handed to CSS and, in Phase 7, to PptxGenJS without conversion surprises.
 */
const HexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Colors must be six-digit hex values.")
  .transform((value) => value.toLowerCase());

export const THEME_HEADER_STYLES = ["bar", "rule", "side"] as const;

export const SlideThemeSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(80),
  source: z.enum(["builtin", "custom"]),
  background: HexColorSchema,
  surface: HexColorSchema,
  primary: HexColorSchema,
  accent: HexColorSchema,
  text: HexColorSchema,
  muted: HexColorSchema,
  headingFont: z.string().trim().min(1).max(300),
  bodyFont: z.string().trim().min(1).max(300),
  headerStyle: z.enum(THEME_HEADER_STYLES),
});

export type SlideTheme = z.infer<typeof SlideThemeSchema>;
export type ThemeHeaderStyle = (typeof THEME_HEADER_STYLES)[number];

export const updateProjectThemeSchema = z
  .object({
    action: z.literal("set-theme"),
    themeId: z.string().trim().min(1).max(80),
    /** Omit to keep the project's existing imported theme. */
    customTheme: SlideThemeSchema.nullish(),
  })
  .strict();

export type UpdateProjectTheme = z.infer<typeof updateProjectThemeSchema>;

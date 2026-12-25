"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import {
  CUSTOM_SLIDE_THEME_ID,
  DEFAULT_SLIDE_THEME_ID,
  availableSlideThemes,
  resolveSlideTheme,
} from "@/lib/design/slide-themes";
import { extractPptxTheme } from "@/lib/design/pptx-theme";
import { SOURCE_MAX_FILE_BYTES } from "@/lib/sources/upload-limits";
import type { ProjectSummary } from "@/lib/projects/types";
import type { SlideTheme } from "@/lib/validation/theme-schema";

interface ThemeControlsProps {
  projectId: string;
  themeId: string;
  customTheme: SlideTheme | null;
  onThemeChange: (themeId: string, customTheme: SlideTheme | null) => void;
  /** Other toolbar controls, shown in the same row. */
  leading?: ReactNode;
  children?: ReactNode;
}

const firstFamily = (stack: string) =>
  stack.split(",")[0]?.trim().replace(/^["']|["']$/g, "") ?? stack;

export function ThemeSwatches({ theme }: { theme: SlideTheme }) {
  const colors: Array<[string, string]> = [
    ["Background", theme.background],
    ["Surface", theme.surface],
    ["Primary", theme.primary],
    ["Accent", theme.accent],
    ["Text", theme.text],
  ];
  return (
    <span className="inline-flex items-center gap-1" role="img" aria-label={`${theme.name} colours`}>
      {colors.map(([label, color]) => (
        <span
          key={label}
          title={`${label} ${color}`}
          className="h-4 w-4 rounded-sm border border-slate-300"
          style={{ backgroundColor: color }}
        />
      ))}
    </span>
  );
}

export function ThemeControls({
  projectId,
  themeId,
  customTheme,
  onThemeChange,
  leading,
  children,
}: ThemeControlsProps) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [pending, setPending] = useState<SlideTheme | null>(null);

  const activeTheme = resolveSlideTheme(themeId, customTheme);
  const options = availableSlideThemes(customTheme);

  const clearFeedback = () => {
    setError(null);
    setNotice(null);
    setWarning(null);
  };

  const persistTheme = async (
    nextThemeId: string,
    nextCustomTheme?: SlideTheme,
    successMessage?: string,
  ): Promise<boolean> => {
    setSaving(true);
    clearFeedback();

    try {
      const response = await apiFetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "set-theme",
          themeId: nextThemeId,
          ...(nextCustomTheme ? { customTheme: nextCustomTheme } : {}),
        }),
      });

      const body = (await response.json()) as { project?: ProjectSummary };
      if (!body.project) {
        throw new Error("The server did not return the updated project.");
      }

      const savedThemeId = body.project.slideThemeId ?? DEFAULT_SLIDE_THEME_ID;
      onThemeChange(savedThemeId, body.project.customSlideTheme);
      const saved = resolveSlideTheme(savedThemeId, body.project.customSlideTheme);
      setNotice(successMessage ?? `Theme changed to ${saved.name}.`);
      return true;
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.status === 401) {
        router.replace("/signin");
        return false;
      }
      setError(
        caught instanceof Error ? caught.message : "The slide theme could not be saved.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    clearFeedback();
    setPending(null);

    if (!/\.pptx$/i.test(file.name)) {
      setError("Choose a .pptx file to import a theme.");
      return;
    }
    if (file.size > SOURCE_MAX_FILE_BYTES) {
      setError("Theme files must be 100 MB or smaller.");
      return;
    }

    setImporting(true);
    try {
      const result = await extractPptxTheme(file);
      if (!result.theme) {
        setWarning(result.warning ?? "No custom theme was found in this file.");
        return;
      }
      setPending(result.theme);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "The .pptx theme could not be imported.",
      );
    } finally {
      setImporting(false);
    }
  };

  const applyPending = async () => {
    if (!pending) return;
    const theme = pending;
    const ok = await persistTheme(
      CUSTOM_SLIDE_THEME_ID,
      theme,
      `Imported "${theme.name}" and applied it to the deck.`,
    );
    if (ok) setPending(null);
  };

  return (
    <div className="flex w-full flex-wrap gap-2">
      {/* One scrollable row on compact screens keeps the slide in view. */}
      <div className="flex w-full items-center gap-2 overflow-x-auto whitespace-nowrap max-xl:[scrollbar-width:none] xl:flex-wrap xl:overflow-visible">
        {leading}
        <label htmlFor="slide-theme-select" className="whitespace-nowrap text-xs text-slate-600 max-xl:sr-only">
          Theme
        </label>
        <select
          id="slide-theme-select"
          value={themeId}
          onChange={(event) => {
            const next = event.target.value;
            if (next === CUSTOM_SLIDE_THEME_ID && !customTheme) {
              clearFeedback();
              setError("Import a .pptx theme before selecting the custom theme.");
              return;
            }
            setPending(null);
            void persistTheme(next);
          }}
          disabled={saving}
          className="min-w-[8.5rem] max-w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:opacity-50"
        >
          {options.map((theme) => (
            <option key={theme.id} value={theme.id}>
              {theme.name}
            </option>
          ))}
        </select>
        <span className="hidden shrink-0 xl:inline-flex">
          <ThemeSwatches theme={activeTheme} />
        </span>
        {saving ? <Spinner className="h-3.5 w-3.5" /> : null}
        <Button
          size="sm"
          variant="secondary"
          onClick={() => fileRef.current?.click()}
          loading={importing}
          disabled={saving}
          title="Import a .pptx theme file"
        >
          {importing ? "Reading file…" : "Import Theme"}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".pptx"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => void handleFile(event)}
          disabled={importing}
          aria-label="Import .pptx theme file"
        />
        {children}
      </div>

      {pending ? (
        <div
          role="group"
          aria-label="Imported theme preview"
          className="basis-full rounded-md border border-slate-200 bg-slate-50 p-3 text-sm"
        >
          <p className="font-medium text-slate-900">{pending.name}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-700">
            <ThemeSwatches theme={pending} />
            <span>
              Headings: <strong>{firstFamily(pending.headingFont)}</strong>
            </span>
            <span>
              Body: <strong>{firstFamily(pending.bodyFont)}</strong>
            </span>
            <span>Header: {pending.headerStyle}</span>
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="primary" onClick={() => void applyPending()} loading={saving}>
              Apply theme
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setPending(null)} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {warning ? (
        <Alert tone="warning" className="basis-full" onDismiss={() => setWarning(null)}>
          {warning}
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="error" className="basis-full" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="success" className="basis-full" onDismiss={() => setNotice(null)}>
          {notice}
        </Alert>
      ) : null}
    </div>
  );
}

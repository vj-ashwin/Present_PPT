import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
  requireVerifiedToken: vi.fn(),
}));

vi.mock("@/lib/firebase/api-auth", () => {
  class ApiError extends Error {
    constructor(message: string, readonly status: number) {
      super(message);
    }
  }
  return {
    ApiError,
    requireVerifiedToken: mocks.requireVerifiedToken,
    errorResponse: (error: unknown) => {
      const status = error instanceof ApiError ? error.status : 500;
      const message = error instanceof Error ? error.message : "Request failed.";
      return new Response(JSON.stringify({ error: message }), { status });
    },
  };
});

vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: mocks.getAdminDb }));

import { GET, PUT } from "@/app/api/settings/preferences/route";
import {
  createThemeController,
  readSavedThemePreference,
  resolveTheme,
  THEME_STORAGE_KEY,
  type ThemeMediaQuery,
  type ThemePreference,
} from "@/lib/theme/theme";

class MemoryStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

class FakeMediaQuery implements ThemeMediaQuery {
  private readonly listeners = new Set<(event: { matches: boolean }) => void>();

  constructor(public matches: boolean) {}

  addEventListener(
    _type: "change",
    listener: (event: { matches: boolean }) => void,
  ): void {
    this.listeners.add(listener);
  }

  removeEventListener(
    _type: "change",
    listener: (event: { matches: boolean }) => void,
  ): void {
    this.listeners.delete(listener);
  }

  change(matches: boolean): void {
    this.matches = matches;
    for (const listener of this.listeners) listener({ matches });
  }
}

function createHarness(
  initialPreference: ThemePreference | null = null,
  systemPrefersDark = false,
) {
  const storage = new MemoryStorage();
  if (initialPreference) storage.setItem(THEME_STORAGE_KEY, initialPreference);
  const classes = new Set<string>();
  const attributes = new Map<string, string>();
  const root = {
    classList: {
      toggle(name: string, enabled?: boolean): boolean {
        if (enabled) classes.add(name);
        else classes.delete(name);
        return classes.has(name);
      },
    },
    setAttribute(name: string, value: string) {
      attributes.set(name, value);
    },
    style: { colorScheme: "" },
  };
  const mediaQuery = new FakeMediaQuery(systemPrefersDark);
  const onChange = vi.fn();
  const controller = createThemeController(
    { root, getStorage: () => storage, mediaQuery },
    onChange,
  );

  return { storage, classes, attributes, root, mediaQuery, onChange, controller };
}

describe("Phase 9C appearance theme", () => {
  beforeEach(() => vi.clearAllMocks());

  it("defaults to system when localStorage is empty or contains an unknown value", () => {
    const storage = new MemoryStorage();
    expect(readSavedThemePreference(() => storage)).toBe("system");
    storage.setItem(THEME_STORAGE_KEY, "sepia");
    expect(readSavedThemePreference(() => storage)).toBe("system");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it.each([
    ["light", false, "light"],
    ["dark", true, "dark"],
  ] as const)("persists %s and applies the expected root theme", (mode, isDark, resolved) => {
    const harness = createHarness();
    harness.controller.setPreference(mode);

    expect(harness.storage.getItem(THEME_STORAGE_KEY)).toBe(mode);
    expect(harness.classes.has("dark")).toBe(isDark);
    expect(harness.attributes.get("data-theme")).toBe(resolved);
    expect(harness.root.style.colorScheme).toBe(resolved);
    harness.controller.dispose();
  });

  it("follows system color-scheme changes only while system mode is selected", () => {
    const harness = createHarness("system", false);
    expect(harness.attributes.get("data-theme")).toBe("light");

    harness.mediaQuery.change(true);
    expect(harness.attributes.get("data-theme")).toBe("dark");
    expect(harness.classes.has("dark")).toBe(true);

    harness.controller.setPreference("light");
    harness.mediaQuery.change(true);
    expect(harness.attributes.get("data-theme")).toBe("light");
    expect(harness.classes.has("dark")).toBe(false);
    harness.controller.dispose();
  });

  it("keeps slide preview and Mermaid output isolated from the app palette", () => {
    const previewSource = readFileSync("components/workspace/slide-preview.tsx", "utf8");
    const mermaidSource = readFileSync("components/workspace/mermaid-renderer.tsx", "utf8");
    const mermaidConfig = readFileSync("lib/visuals/mermaid-config.ts", "utf8");
    const styles = readFileSync("app/globals.css", "utf8");

    expect(previewSource).toContain('data-slide-theme="light"');
    expect(previewSource).toContain("backgroundColor: theme.background");
    expect(styles).toContain("html[data-theme=\"dark\"] .slide-theme-isolated");
    expect(styles).toContain("--color-slate-900: #0f172a");
    expect(styles).toContain("--theme-button-bg: #2563eb");
    expect(styles).toContain("background-color: var(--theme-button-bg)");
    expect(mermaidConfig).toContain('theme: "neutral"');
    expect(mermaidSource).toContain('data-slide-theme={slideVariant ? "light" : undefined}');
  });

  it("loads and saves the signed-in user's theme preference", async () => {
    const doc = {
      get: vi.fn().mockResolvedValue({
        data: () => ({ preferences: { theme: "dark" } }),
      }),
      set: vi.fn().mockResolvedValue(undefined),
    };
    const userDoc = vi.fn(() => doc);
    const adminDb = {
      collection: vi.fn(() => ({ doc: userDoc })),
    };
    mocks.requireVerifiedToken.mockResolvedValue({ uid: "owner-1" });
    mocks.getAdminDb.mockReturnValue(adminDb);

    const getResponse = await GET(new Request("http://localhost/api/settings/preferences") as never);
    expect(await getResponse.json()).toEqual({ theme: "dark" });

    const putResponse = await PUT(
      new Request("http://localhost/api/settings/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: "light" }),
      }) as never,
    );
    expect(putResponse.status).toBe(200);
    expect(doc.set).toHaveBeenCalledWith(
      { preferences: { theme: "light" } },
      { merge: true },
    );
    expect(adminDb.collection).toHaveBeenCalledWith("users");
    expect(userDoc).toHaveBeenCalledWith("owner-1");
  });
});

"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { onAuthStateChanged } from "firebase/auth";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { getFirebaseAuth } from "@/lib/firebase/client";
import {
  createThemeController,
  isThemePreference,
  SYSTEM_THEME_QUERY,
  type ResolvedTheme,
  type ThemeController,
  type ThemePreference,
} from "./theme";

interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  syncError: string | null;
  setPreference: (preference: ThemePreference) => Promise<void>;
}

interface ThemePreferenceResponse {
  theme?: unknown;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function themeColor(theme: ResolvedTheme): string {
  return theme === "dark" ? "#0b1120" : "#f8fafc";
}

function updateThemeColor(theme: ResolvedTheme): void {
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute("content", themeColor(theme));
}

async function saveProfilePreference(theme: ThemePreference): Promise<void> {
  await apiFetch("/api/settings/preferences", {
    method: "PUT",
    body: JSON.stringify({ theme }),
  });
}

function describeSyncError(error: unknown): string {
  return error instanceof ApiClientError
    ? error.message
    : "Could not sync this appearance preference to your account.";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const controllerRef = useRef<ThemeController | null>(null);
  const localChangeVersion = useRef(0);
  const [preference, setPreferenceState] = useState<ThemePreference>("system");
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>("light");
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    let controller: ThemeController | null = null;

    try {
      controller = createThemeController(
        {
          root: document.documentElement,
          getStorage: () => window.localStorage,
          mediaQuery: window.matchMedia(SYSTEM_THEME_QUERY),
        },
        (state) => {
          setPreferenceState(state.preference);
          setResolvedTheme(state.resolvedTheme);
          updateThemeColor(state.resolvedTheme);
        },
      );
      controllerRef.current = controller;
    } catch {
      document.documentElement.dataset.theme = "light";
      document.documentElement.classList.remove("dark");
      document.documentElement.style.colorScheme = "light";
      updateThemeColor("light");
    }

    return () => {
      controller?.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    let syncRequest = 0;

    try {
      unsubscribe = onAuthStateChanged(getFirebaseAuth(), (user) => {
        const currentRequest = ++syncRequest;
        if (!user) {
          setSyncError(null);
          return;
        }

        const versionAtLogin = localChangeVersion.current;
        void (async () => {
          try {
            const response = await apiFetch("/api/settings/preferences");
            const body = (await response.json()) as ThemePreferenceResponse;
            if (cancelled || currentRequest !== syncRequest) return;

            const savedPreference = isThemePreference(body.theme)
              ? body.theme
              : null;
            const controller = controllerRef.current;
            if (
              savedPreference &&
              localChangeVersion.current === versionAtLogin
            ) {
              controller?.setPreference(savedPreference);
            } else if (!savedPreference && controller) {
              await saveProfilePreference(controller.state.preference);
            }
            setSyncError(null);
          } catch (error) {
            if (!cancelled && currentRequest === syncRequest) {
              setSyncError(describeSyncError(error));
            }
          }
        })();
      });
    } catch {
      // Firebase configuration may be absent on public pages or local previews.
    }

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const setPreference = useCallback(async (nextPreference: ThemePreference) => {
    localChangeVersion.current += 1;
    controllerRef.current?.setPreference(nextPreference);
    setPreferenceState(nextPreference);
    setSyncError(null);

    try {
      const currentUser = getFirebaseAuth().currentUser;
      if (currentUser) await saveProfilePreference(nextPreference);
    } catch (error) {
      setSyncError(describeSyncError(error));
    }
  }, []);

  const value = useMemo(
    () => ({ preference, resolvedTheme, syncError, setPreference }),
    [preference, resolvedTheme, setPreference, syncError],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used inside ThemeProvider.");
  return value;
}

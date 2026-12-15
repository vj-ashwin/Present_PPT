export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "present_ppt_theme";
export const SYSTEM_THEME_QUERY = "(prefers-color-scheme: dark)";

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

export function normalizeThemePreference(value: unknown): ThemePreference {
  return isThemePreference(value) ? value : "system";
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}

export interface ThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ThemeRoot {
  classList: Pick<DOMTokenList, "toggle">;
  setAttribute(name: string, value: string): void;
  style: { colorScheme: string };
}

export interface ThemeMediaQuery {
  matches: boolean;
  addEventListener(
    type: "change",
    listener: (event: { matches: boolean }) => void,
  ): void;
  removeEventListener(
    type: "change",
    listener: (event: { matches: boolean }) => void,
  ): void;
}

export interface ThemeControllerEnvironment {
  root: ThemeRoot;
  getStorage: () => ThemeStorage;
  mediaQuery: ThemeMediaQuery;
}

export interface ThemeControllerState {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
}

export interface ThemeController {
  readonly state: ThemeControllerState;
  setPreference: (preference: ThemePreference) => void;
  dispose: () => void;
}

export function readSavedThemePreference(
  getStorage: () => ThemeStorage,
): ThemePreference {
  try {
    return normalizeThemePreference(
      getStorage().getItem(THEME_STORAGE_KEY),
    );
  } catch {
    return "system";
  }
}

function persistThemePreference(
  getStorage: () => ThemeStorage,
  preference: ThemePreference,
): void {
  try {
    getStorage().setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // The active session can still use the chosen theme when storage is blocked.
  }
}

export function createThemeController(
  environment: ThemeControllerEnvironment,
  onChange: (state: ThemeControllerState) => void,
): ThemeController {
  let preference = readSavedThemePreference(environment.getStorage);
  let systemPrefersDark = environment.mediaQuery.matches;
  let resolvedTheme = resolveTheme(preference, systemPrefersDark);

  const apply = () => {
    resolvedTheme = resolveTheme(preference, systemPrefersDark);
    environment.root.classList.toggle("dark", resolvedTheme === "dark");
    environment.root.setAttribute("data-theme", resolvedTheme);
    environment.root.style.colorScheme = resolvedTheme;
    onChange({ preference, resolvedTheme });
  };

  const handleSystemChange = (event: { matches: boolean }) => {
    systemPrefersDark = event.matches;
    if (preference === "system") apply();
  };

  environment.mediaQuery.addEventListener("change", handleSystemChange);
  apply();

  return {
    get state() {
      return { preference, resolvedTheme };
    },
    setPreference(nextPreference) {
      preference = normalizeThemePreference(nextPreference);
      persistThemePreference(environment.getStorage, preference);
      apply();
    },
    dispose() {
      environment.mediaQuery.removeEventListener("change", handleSystemChange);
    },
  };
}

export const DISPLAY_LIMIT = 12;
export const RECENT_SEARCHES_KEY = "present-ppt:recent-image-searches";
export const MAX_RECENT_SEARCHES = 8;

export function readRecentSearches(): string[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const seen = new Set<string>();
    const values: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const value = item.trim().replace(/\s+/g, " ").slice(0, 80);
      if (!value) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      values.push(value);
      if (values.length >= MAX_RECENT_SEARCHES) break;
    }
    return values;
  } catch {
    return [];
  }
}

export function rememberRecentSearch(previous: string[], query: string): string[] {
  const value = query.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!value) return previous;

  return [
    value,
    ...previous.filter((item) => item.toLowerCase() !== value.toLowerCase()),
  ].slice(0, MAX_RECENT_SEARCHES);
}

export function persistRecentSearches(values: string[]): void {
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(values));
  } catch {
    // Private browsing or storage limits can disable localStorage.
  }
}

export function filterSearchValues(values: string[], query: string): string[] {
  const term = query.trim().toLowerCase();
  if (!term) return values;

  return values.filter((value) => {
    const lower = value.toLowerCase();
    return lower.includes(term) && lower !== term;
  });
}

export function SearchSuggestionsDropdown({
  recent,
  suggestions,
  onPick,
}: {
  recent: string[];
  suggestions: string[];
  onPick: (value: string) => void;
}) {
  if (recent.length === 0 && suggestions.length === 0) return null;

  return (
    <div
      id="image-search-suggestions"
      role="listbox"
      aria-label="Image search suggestions"
      className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-slate-200 bg-white py-1 shadow-lg"
      onPointerDown={(event) => event.preventDefault()}
    >
      {recent.length > 0 && (
        <div>
          <p className="px-3 pt-2 pb-1 text-xs font-medium text-slate-600">
            Recent searches
          </p>
          {recent.map((value) => (
            <button
              key={`recent-${value}`}
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => onPick(value)}
              className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50"
            >
              {value}
            </button>
          ))}
        </div>
      )}
      {suggestions.length > 0 && (
        <div>
          <p className="px-3 pt-2 pb-1 text-xs font-medium text-slate-600">
            {recent.length > 0 ? "Suggestions" : "Suggested searches"}
          </p>
          {suggestions.map((value) => (
            <button
              key={`suggested-${value}`}
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => onPick(value)}
              className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50"
            >
              {value}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}


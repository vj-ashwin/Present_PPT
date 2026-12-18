/* eslint-disable @next/next/no-img-element -- remote images come from arbitrary, user-selected hosts */
"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { WikimediaImage } from "@/lib/validation/outline-schema";
import {
  buildImageSearchSuggestions,
  dedupeImages,
  type ImageSearchContext,
  type WikimediaSearchResult,
} from "@/lib/visuals/wikimedia";
import { getDisplayImageUrl } from "@/lib/visuals/image-url";
import type { StockAvailability } from "@/lib/visuals/stock";

interface WikimediaImagePickerProps {
  projectId: string;
  initialQuery?: string;
  searchContext?: ImageSearchContext;
  onSelect: (image: WikimediaImage | null) => Promise<boolean> | boolean;
  onClose: () => void;
  currentImage?: WikimediaImage | null;
}

type PickerTab = "wikimedia" | "url" | "stock" | "google";
type SearchField = "wikimedia" | "stock" | "google";
type ExternalStatus = "idle" | "loading" | "ok" | "error";

const DISPLAY_LIMIT = 12;
const RECENT_SEARCHES_KEY = "present-ppt:recent-image-searches";
const MAX_RECENT_SEARCHES = 8;

function readRecentSearches(): string[] {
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

function rememberRecentSearch(previous: string[], query: string): string[] {
  const value = query.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!value) return previous;

  return [
    value,
    ...previous.filter((item) => item.toLowerCase() !== value.toLowerCase()),
  ].slice(0, MAX_RECENT_SEARCHES);
}

function persistRecentSearches(values: string[]): void {
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(values));
  } catch {
    // Private browsing or storage limits can disable localStorage.
  }
}

function filterSearchValues(values: string[], query: string): string[] {
  const term = query.trim().toLowerCase();
  if (!term) return values;

  return values.filter((value) => {
    const lower = value.toLowerCase();
    return lower.includes(term) && lower !== term;
  });
}

function SearchSuggestionsDropdown({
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
          <p className="px-3 pt-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">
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
          <p className="px-3 pt-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">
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

function fileLabel(title: string): string {
  const label = title.replace(/^File:/i, "").trim();
  // Stock providers use a comma-separated tag dump as the title. Keep the
  // first few tags so the image card stays readable.
  const tags = label.split(",").map((tag) => tag.trim()).filter(Boolean);
  if (tags.length >= 5) return `${tags.slice(0, 3).join(", ")}…`;
  return label || "Image";
}

function hostFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "external source";
  }
}

function titleFromUrl(url: string): string {
  try {
    const path = new URL(url).pathname;
    const last = path.split("/").filter(Boolean).pop() ?? "Pasted image";
    const decoded = decodeURIComponent(last).replace(/[?#].*$/, "");
    return decoded || "Pasted image";
  } catch {
    return "Pasted image";
  }
}

export function WikimediaImagePicker({
  projectId,
  initialQuery,
  searchContext,
  onSelect,
  onClose,
  currentImage,
}: WikimediaImagePickerProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<PickerTab>("wikimedia");
  const [focusedSearchField, setFocusedSearchField] = useState<SearchField | null>(
    null,
  );
  const [isEditingQuery, setIsEditingQuery] = useState(false);

  // Both search tabs share one query so prefilled slide keywords and edits stay
  // in sync when the teacher switches between Wikimedia and Stock photos.
  const [searchQuery, setSearchQuery] = useState(initialQuery ?? "");
  const [recentSearches, setRecentSearches] = useState<string[]>(readRecentSearches);

  // Wikimedia search
  const [results, setResults] = useState<WikimediaImage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nextOffset, setNextOffset] = useState<number | undefined>(undefined);
  const [hasSearched, setHasSearched] = useState(false);

  // Stock photos
  const [stockAvailability, setStockAvailability] = useState<StockAvailability | null>(null);
  const [stockResults, setStockResults] = useState<WikimediaImage[]>([]);
  const [stockLoading, setStockLoading] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);
  const [stockSearched, setStockSearched] = useState(false);

  // Google Images (SerpApi), shown only when the server has a key
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [googleResults, setGoogleResults] = useState<WikimediaImage[]>([]);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [googleSearched, setGoogleSearched] = useState(false);

  // Pasted external URL
  const [externalUrl, setExternalUrl] = useState("");
  const [externalCaption, setExternalCaption] = useState("");
  const [externalCredit, setExternalCredit] = useState("");
  const [externalStatus, setExternalStatus] = useState<ExternalStatus>("idle");
  const [externalError, setExternalError] = useState<string | null>(null);
  const [externalDimensions, setExternalDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);

  const [selectedImage, setSelectedImage] = useState<WikimediaImage | null>(
    currentImage ?? null,
  );

  const handleAuthFailure = useCallback(
    (err: unknown): boolean => {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return true;
      }
      return false;
    },
    [router],
  );

  const rememberSearch = useCallback((value: string) => {
    setRecentSearches((previous) => {
      const next = rememberRecentSearch(previous, value);
      persistRecentSearches(next);
      return next;
    });
  }, []);

  const fetchWikimedia = useCallback(
    async (searchQuery: string, offset: number, append: boolean) => {
      const trimmed = searchQuery.trim();
      if (!trimmed) return;

      setLoading(true);
      setError(null);

      try {
        const response = await apiFetch(
          `/api/projects/${projectId}/visuals?action=search-images&q=${encodeURIComponent(trimmed)}&limit=${DISPLAY_LIMIT}&offset=${offset}`,
        );
        const data = (await response.json()) as { results?: WikimediaSearchResult };
        const incoming = dedupeImages(data.results?.images ?? []);

        setResults((prev) =>
          append ? dedupeImages([...prev, ...incoming]) : incoming,
        );
        setNextOffset(data.results?.nextOffset);
        setHasSearched(true);
        setSearchQuery(trimmed);
        rememberSearch(trimmed);
      } catch (err) {
        if (handleAuthFailure(err)) return;
        setError(err instanceof Error ? err.message : "Failed to search images");
      } finally {
        setLoading(false);
      }
    },
    [handleAuthFailure, projectId, rememberSearch],
  );

  const fetchStock = useCallback(
    async (searchQuery: string) => {
      const trimmed = searchQuery.trim();
      if (!trimmed) return;

      setStockLoading(true);
      setStockError(null);

      try {
        const response = await apiFetch(
          `/api/projects/${projectId}/visuals?action=search-stock&q=${encodeURIComponent(trimmed)}&limit=12`,
        );
        const data = (await response.json()) as { results?: { images?: WikimediaImage[] } };
        setStockResults(dedupeImages(data.results?.images ?? []));
        setStockSearched(true);
        setSearchQuery(trimmed);
        rememberSearch(trimmed);
      } catch (err) {
        if (handleAuthFailure(err)) return;
        setStockError(
          err instanceof Error ? err.message : "Failed to search stock photos",
        );
      } finally {
        setStockLoading(false);
      }
    },
    [handleAuthFailure, projectId, rememberSearch],
  );

  const fetchGoogle = useCallback(
    async (searchQuery: string) => {
      const trimmed = searchQuery.trim();
      if (!trimmed) return;

      setGoogleLoading(true);
      setGoogleError(null);

      try {
        const response = await apiFetch(
          `/api/projects/${projectId}/visuals?action=search-google&q=${encodeURIComponent(trimmed)}&limit=12`,
        );
        const data = (await response.json()) as { results?: { images?: WikimediaImage[] } };
        setGoogleResults(dedupeImages(data.results?.images ?? []));
        setGoogleSearched(true);
        setSearchQuery(trimmed);
        rememberSearch(trimmed);
      } catch (err) {
        if (handleAuthFailure(err)) return;
        setGoogleError(
          err instanceof Error ? err.message : "Failed to search Google Images",
        );
      } finally {
        setGoogleLoading(false);
      }
    },
    [handleAuthFailure, projectId, rememberSearch],
  );

  // Check optional stock keys and auto-run the suggested keyword search once.
  useEffect(() => {
    let cancelled = false;

    async function loadAvailability() {
      try {
        const response = await apiFetch(
          `/api/projects/${projectId}/visuals?action=image-sources`,
        );
        const data = (await response.json()) as {
          stock?: StockAvailability;
          google?: boolean;
        };
        if (!cancelled) {
          setStockAvailability(data.stock ?? { pexels: false, pixabay: false });
          setGoogleEnabled(Boolean(data.google));
        }
      } catch (err) {
        if (!cancelled && !handleAuthFailure(err)) {
          setStockAvailability({ pexels: false, pixabay: false });
        }
      }
    }

    void loadAvailability();
    return () => {
      cancelled = true;
    };
  }, [handleAuthFailure, projectId]);

  const suggestionContext: ImageSearchContext = searchContext ?? {
    title: initialQuery ?? "",
  };
  const { recent: recentSuggestions, suggested: keywordSuggestions } =
    buildImageSearchSuggestions(suggestionContext, recentSearches);
  const suggestionFilter = isEditingQuery ? searchQuery : "";
  const recentMatches = filterSearchValues(recentSuggestions, suggestionFilter);
  const keywordMatches = filterSearchValues(keywordSuggestions, suggestionFilter);
  const hasSuggestions = recentMatches.length > 0 || keywordMatches.length > 0;

  const runWikimediaSearch = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setSearchQuery(trimmed);
    setIsEditingQuery(false);
    setFocusedSearchField(null);
    void fetchWikimedia(trimmed, 0, false);
  };

  const runStockSearch = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setSearchQuery(trimmed);
    setIsEditingQuery(false);
    setFocusedSearchField(null);
    void fetchStock(trimmed);
  };

  const runGoogleSearch = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setSearchQuery(trimmed);
    setIsEditingQuery(false);
    setFocusedSearchField(null);
    void fetchGoogle(trimmed);
  };

  const handleGoogleSearch = (event: React.FormEvent) => {
    event.preventDefault();
    runGoogleSearch(searchQuery);
  };

  const handleWikimediaSearch = (event: React.FormEvent) => {
    event.preventDefault();
    runWikimediaSearch(searchQuery);
  };

  const handleLoadMore = () => {
    if (nextOffset === undefined) return;
    void fetchWikimedia(searchQuery, nextOffset, true);
  };

  const handleStockSearch = (event: React.FormEvent) => {
    event.preventDefault();
    runStockSearch(searchQuery);
  };

  const handleSuggestionPick = (value: string) => {
    if (activeTab === "stock") {
      runStockSearch(value);
    } else if (activeTab === "google") {
      runGoogleSearch(value);
    } else {
      runWikimediaSearch(value);
    }
  };

  const handleSearchBlur = (
    event: React.FocusEvent<HTMLInputElement>,
    field: SearchField,
  ) => {
    const next = event.relatedTarget as Node | null;
    if (!next || !event.currentTarget.parentElement?.contains(next)) {
      setFocusedSearchField((current) => (current === field ? null : current));
    }
  };

  const toggleSelect = (image: WikimediaImage) => {
    setSelectedImage((prev) => (prev?.url === image.url ? null : image));
  };

  const removeCurrentImage = async () => {
    setSelectedImage(null);
    const removed = await onSelect(null);
    if (removed) onClose();
  };

  const handleExternalUrlChange = (value: string) => {
    setExternalUrl(value);
    setExternalDimensions(null);
    setExternalError(null);
    setExternalStatus(/^https:\/\//i.test(value.trim()) ? "loading" : "idle");
  };

  const externalIsHttps = /^https:\/\//i.test(externalUrl.trim());
  const externalReady = externalIsHttps && externalStatus === "ok";

  const buildExternalImage = (): WikimediaImage | null => {
    const url = externalUrl.trim();
    if (!/^https:\/\//i.test(url) || externalStatus !== "ok") return null;

    return {
      title: titleFromUrl(url),
      url,
      thumbnailUrl: url,
      ...(externalDimensions
        ? { width: externalDimensions.width, height: externalDimensions.height }
        : {}),
      license: "External image (verify reuse rights)",
      attribution:
        externalCredit.trim() || `External image from ${hostFromUrl(url)}`,
      description: externalCaption.trim() || undefined,
      source: "external",
    };
  };

  const selectedIsCurrent =
    Boolean(selectedImage && currentImage) &&
    selectedImage?.url === currentImage?.url;

  const canConfirm =
    activeTab === "url" ? externalReady : Boolean(selectedImage) && !selectedIsCurrent;

  const handleConfirm = async () => {
    let image: WikimediaImage | null = null;

    if (activeTab === "url") {
      image = buildExternalImage();
    } else if (selectedImage && !selectedIsCurrent) {
      image = selectedImage;
    }

    if (!image) return;

    const saved = await onSelect(image);
    if (saved) onClose();
  };

  const stockEnabled = Boolean(
    stockAvailability && (stockAvailability.pexels || stockAvailability.pixabay),
  );

  const renderGrid = (images: WikimediaImage[]) => (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {images.map((image, index) => {
        const isSelected = selectedImage?.url === image.url;
        return (
          <button
            key={`${image.url}-${index}`}
            type="button"
            onClick={() => toggleSelect(image)}
            className={`relative aspect-square rounded-lg border-2 overflow-hidden transition-all ${
              isSelected
                ? "border-blue-600 ring-2 ring-blue-600/20"
                : "border-slate-200 hover:border-slate-300"
            }`}
            aria-pressed={isSelected}
            title={fileLabel(image.title)}
          >
            <img
              src={getDisplayImageUrl(image.thumbnailUrl)}
              alt={fileLabel(image.title)}
              className="w-full h-full object-cover"
              loading="lazy"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-black/50 opacity-0 hover:opacity-100 transition-opacity flex items-end p-2">
              <p className="text-white text-xs truncate w-full">
                {fileLabel(image.title)}
              </p>
            </div>
            {isSelected && (
              <div className="absolute top-1 right-1 rounded-full bg-blue-600 p-0.5">
                <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
              </div>
            )}
          </button>
        );
      })}
    </div>
  );

  const emptyState = (message: string) => (
    <div className="flex flex-col items-center justify-center h-56 text-center text-slate-500">
      <svg className="w-12 h-12 mb-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
      <p className="text-sm max-w-xs">{message}</p>
    </div>
  );

  return (
    <div className="flex flex-col h-full max-h-[85vh] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
        <h3 className="font-semibold text-slate-900">Add an image</h3>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          aria-label="Close"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 px-4" role="tablist" aria-label="Image sources">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "wikimedia"}
          onClick={() => {
            setActiveTab("wikimedia");
            setFocusedSearchField(null);
            setIsEditingQuery(false);
          }}
          className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
            activeTab === "wikimedia"
              ? "border-blue-700 text-blue-700"
              : "border-transparent text-slate-600 hover:text-slate-900"
          }`}
        >
          Wikimedia
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "url"}
          onClick={() => {
            setActiveTab("url");
            setFocusedSearchField(null);
            setIsEditingQuery(false);
          }}
          className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
            activeTab === "url"
              ? "border-blue-700 text-blue-700"
              : "border-transparent text-slate-600 hover:text-slate-900"
          }`}
        >
          Paste image URL
        </button>
        {stockEnabled && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "stock"}
            onClick={() => {
              setActiveTab("stock");
              setFocusedSearchField(null);
              setIsEditingQuery(false);
            }}
            className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              activeTab === "stock"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            Stock photos
          </button>
        )}
        {googleEnabled && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "google"}
            onClick={() => {
              setActiveTab("google");
              setFocusedSearchField(null);
              setIsEditingQuery(false);
            }}
            className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              activeTab === "google"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            Google Images
          </button>
        )}
      </div>

      {/* Current slide image */}
      {currentImage && (
        <div className="px-4 py-3 border-b border-slate-200 bg-blue-50">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={getDisplayImageUrl(currentImage.thumbnailUrl)}
                alt={fileLabel(currentImage.title)}
                className="w-12 h-12 object-cover rounded border border-slate-200 bg-white"
                referrerPolicy="no-referrer"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900 truncate">
                  Attached: {fileLabel(currentImage.title)}
                </p>
                <p className="text-xs text-slate-500 truncate">
                  {currentImage.attribution}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void removeCurrentImage()}
              className="shrink-0 rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
            >
              Remove from slide
            </button>
          </div>
        </div>
      )}

      {/* Tab body */}
      <div className="flex-1 overflow-y-auto p-4">
        {activeTab === "wikimedia" && (
          <div className="space-y-4">
            <form onSubmit={handleWikimediaSearch} className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsEditingQuery(true);
                  }}
                  onFocus={() => {
                    setFocusedSearchField("wikimedia");
                    setIsEditingQuery(false);
                  }}
                  onBlur={(e) => handleSearchBlur(e, "wikimedia")}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setFocusedSearchField(null);
                  }}
                  placeholder="Short keywords, e.g. 'muscle tissue' or 'fish gills'"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  disabled={loading}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-controls="image-search-suggestions"
                  aria-expanded={
                    focusedSearchField === "wikimedia" && hasSuggestions
                  }
                />
                {focusedSearchField === "wikimedia" && hasSuggestions && (
                  <SearchSuggestionsDropdown
                    recent={recentMatches}
                    suggestions={keywordMatches}
                    onPick={handleSuggestionPick}
                  />
                )}
              </div>
              <button
                type="submit"
                disabled={loading || !searchQuery.trim()}
                className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
              >
                {loading && results.length === 0 ? <Spinner className="h-4 w-4" /> : "Search"}
              </button>
            </form>
            <p className="text-xs text-slate-500">
              Scanned PDF/DjVu books are filtered out. Wikipedia article lead images are included automatically.
            </p>
            {error && <p className="text-sm text-red-600">{error}</p>}

            {results.length > 0 && renderGrid(results)}

            {loading && results.length > 0 && (
              <div className="flex justify-center py-3">
                <Spinner className="h-5 w-5" />
              </div>
            )}

            {!loading && hasSearched && results.length === 0 && !error &&
              emptyState("No images found. Try shorter, more specific keywords.")}

            {!hasSearched && results.length === 0 &&
              emptyState("Search Wikimedia Commons and Wikipedia for diagrams, photos, and illustrations.")}

            {nextOffset !== undefined && results.length > 0 && (
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loading}
                className="w-full rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed"
              >
                {loading ? <Spinner className="h-4 w-4 mx-auto" /> : "Load more images"}
              </button>
            )}
          </div>
        )}

        {activeTab === "url" && (
          <div className="space-y-4 max-w-2xl">
            <div>
              <label htmlFor="external-image-url" className="block text-sm font-medium text-slate-700 mb-1">
                Direct image URL
              </label>
              <input
                id="external-image-url"
                type="url"
                value={externalUrl}
                onChange={(e) => handleExternalUrlChange(e.target.value)}
                placeholder="https://example.com/diagram.jpg"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                spellCheck={false}
              />
              <p className="mt-1 text-xs text-slate-500">
                Use “Copy image address” from Google Images or an educational site. Only direct https:// image links work.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="external-image-caption" className="block text-sm font-medium text-slate-700 mb-1">
                  Caption <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="external-image-caption"
                  type="text"
                  value={externalCaption}
                  onChange={(e) => setExternalCaption(e.target.value)}
                  placeholder="e.g. Gill structure"
                  maxLength={200}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label htmlFor="external-image-credit" className="block text-sm font-medium text-slate-700 mb-1">
                  Source credit <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="external-image-credit"
                  type="text"
                  value={externalCredit}
                  onChange={(e) => setExternalCredit(e.target.value)}
                  placeholder={`e.g. ${hostFromUrl(externalUrl || "https://example.com")} / Author name`}
                  maxLength={200}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>

            {externalUrl.trim() && externalIsHttps && (
              <div>
                {externalStatus === "error" ? (
                  <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {externalError ??
                      "Could not load an image from that URL. Paste a direct image address, not a web page."}
                  </div>
                ) : (
                  <div className="relative rounded-lg border border-slate-200 bg-slate-50 overflow-hidden min-h-[180px] flex items-center justify-center">
                    <img
                      src={getDisplayImageUrl(externalUrl.trim())}
                      alt="Pasted image preview"
                      className="max-h-[320px] w-auto max-w-full object-contain"
                      referrerPolicy="no-referrer"
                      onLoad={(event) => {
                        const { naturalWidth, naturalHeight } = event.currentTarget;
                        setExternalDimensions(
                          naturalWidth > 0 && naturalHeight > 0
                            ? { width: naturalWidth, height: naturalHeight }
                            : null,
                        );
                        setExternalStatus("ok");
                        setExternalError(null);
                      }}
                      onError={() => {
                        setExternalStatus("error");
                        setExternalError(
                          "Could not load an image from that URL. Paste a direct image address, not a web page.",
                        );
                      }}
                    />
                    {externalStatus === "loading" && (
                      <div className="absolute inset-0 flex items-center justify-center bg-slate-50/70">
                        <Spinner className="h-6 w-6" />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {externalUrl.trim() && !externalIsHttps && (
              <p className="text-xs text-amber-700">
                The URL must start with https://.
              </p>
            )}

            <p className="text-xs text-slate-500">
              External images keep the credit you enter. Check that you have permission to reuse the image in teaching material.
            </p>
          </div>
        )}

        {activeTab === "stock" && stockEnabled && (
          <div className="space-y-4">
            <form onSubmit={handleStockSearch} className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsEditingQuery(true);
                  }}
                  onFocus={() => {
                    setFocusedSearchField("stock");
                    setIsEditingQuery(false);
                  }}
                  onBlur={(e) => handleSearchBlur(e, "stock")}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setFocusedSearchField(null);
                  }}
                  placeholder="Search free stock photos, e.g. 'fish processing'"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  disabled={stockLoading}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-controls="image-search-suggestions"
                  aria-expanded={
                    focusedSearchField === "stock" && hasSuggestions
                  }
                />
                {focusedSearchField === "stock" && hasSuggestions && (
                  <SearchSuggestionsDropdown
                    recent={recentMatches}
                    suggestions={keywordMatches}
                    onPick={handleSuggestionPick}
                  />
                )}
              </div>
              <button
                type="submit"
                disabled={stockLoading || !searchQuery.trim()}
                className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
              >
                {stockLoading ? <Spinner className="h-4 w-4" /> : "Search"}
              </button>
            </form>
            <p className="text-xs text-slate-500">
              Free stock photography from {stockAvailability?.pexels ? "Pexels" : ""}
              {stockAvailability?.pexels && stockAvailability?.pixabay ? " and " : ""}
              {stockAvailability?.pixabay ? "Pixabay" : ""}.
            </p>
            {stockError && <p className="text-sm text-red-600">{stockError}</p>}

            {stockResults.length > 0 && renderGrid(stockResults)}

            {stockLoading && stockResults.length === 0 && (
              <div className="flex justify-center py-8">
                <Spinner className="h-6 w-6" />
              </div>
            )}

            {!stockLoading && stockSearched && stockResults.length === 0 && !stockError &&
              emptyState("No stock photos found. Try a broader keyword.")}

            {!stockSearched && stockResults.length === 0 &&
              emptyState("Search free stock photography for clean high-resolution images.")}
          </div>
        )}

        {activeTab === "google" && googleEnabled && (
          <div className="space-y-4">
            <form onSubmit={handleGoogleSearch} className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsEditingQuery(true);
                  }}
                  onFocus={() => {
                    setFocusedSearchField("google");
                    setIsEditingQuery(false);
                  }}
                  onBlur={(e) => handleSearchBlur(e, "google")}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setFocusedSearchField(null);
                  }}
                  placeholder="Search Google Images, e.g. 'OTEC plant diagram'"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  disabled={googleLoading}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-controls="image-search-suggestions"
                  aria-expanded={
                    focusedSearchField === "google" && hasSuggestions
                  }
                />
                {focusedSearchField === "google" && hasSuggestions && (
                  <SearchSuggestionsDropdown
                    recent={recentMatches}
                    suggestions={keywordMatches}
                    onPick={handleSuggestionPick}
                  />
                )}
              </div>
              <button
                type="submit"
                disabled={googleLoading || !searchQuery.trim()}
                className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
              >
                {googleLoading ? <Spinner className="h-4 w-4" /> : "Search"}
              </button>
            </form>
            <p className="text-xs text-slate-500">
              Results come from Google Images and are third-party. Check you may reuse an image before attaching it; it is copied into your project storage when you attach it.
            </p>
            {googleError && <p className="text-sm text-red-600">{googleError}</p>}

            {googleResults.length > 0 && renderGrid(googleResults)}

            {googleLoading && googleResults.length === 0 && (
              <div className="flex justify-center py-8">
                <Spinner className="h-6 w-6" />
              </div>
            )}

            {!googleLoading && googleSearched && googleResults.length === 0 && !googleError &&
              emptyState("No Google images found. Try different keywords.")}

            {!googleSearched && googleResults.length === 0 &&
              emptyState("Search Google Images for diagrams, photos, and illustrations.")}
          </div>
        )}
      </div>

      {/* Selected summary */}
      {(activeTab === "url" ? externalReady : Boolean(selectedImage)) && (
        <div className="mx-4 mb-2 flex items-center gap-3 rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
          <img
            src={getDisplayImageUrl(
              activeTab === "url"
                ? externalUrl.trim()
                : selectedImage?.thumbnailUrl ?? "",
            )}
            alt="Selected image"
            className="w-10 h-10 object-cover rounded border border-blue-200 bg-white"
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900 truncate">
              {activeTab === "url"
                ? titleFromUrl(externalUrl)
                : fileLabel(selectedImage?.title ?? "Selected image")}
            </p>
            <p className="text-xs text-slate-500 truncate">
              {activeTab === "url"
                ? externalCredit.trim() || `External image from ${hostFromUrl(externalUrl)}`
                : selectedImage?.attribution}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (activeTab === "url") {
                handleExternalUrlChange("");
              } else {
                setSelectedImage(null);
              }
            }}
            className="shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Deselect
          </button>
        </div>
      )}

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-200">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={!canConfirm}
          className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {activeTab === "url"
            ? "Attach pasted image"
            : currentImage
              ? "Replace image"
              : "Attach image"}
        </button>
      </div>

      <div className="px-4 pb-3 text-xs text-slate-500">
        {activeTab === "google"
          ? "Google Images results are third-party: verify reuse rights. The source site is kept as attribution."
          : activeTab === "stock"
          ? "Stock photos keep their provider license and photographer credit."
          : "Wikimedia images store license and attribution with the slide. External URLs store your credit."}
      </div>
    </div>
  );
}

/**
 * Inline image display with attribution
 */
export function WikimediaImageDisplay({
  image,
  onChange,
  onRemove,
}: {
  image: WikimediaImage;
  onChange?: () => void;
  onRemove?: () => void;
}) {
  const [failedPrimary, setFailedPrimary] = useState(false);
  const [failedFallback, setFailedFallback] = useState(false);
  const primaryUrl = getDisplayImageUrl(image.url);
  const fallbackUrl = getDisplayImageUrl(image.thumbnailUrl);
  const hasFallback = fallbackUrl !== primaryUrl;
  const displayUrl = failedPrimary && hasFallback ? fallbackUrl : primaryUrl;
  const unavailable = failedPrimary && (!hasFallback || failedFallback);

  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="aspect-video relative flex items-center justify-center bg-slate-50">
        {unavailable ? (
          <div className="px-6 text-center">
            <p className="text-sm font-semibold text-slate-700">
              Image unavailable
            </p>
            <p className="mt-1 text-xs text-slate-500">
              The provider no longer serves this image. Choose another one.
            </p>
          </div>
        ) : (
          <img
            src={displayUrl}
            alt={fileLabel(image.title)}
            className="w-full h-full object-contain p-2"
            referrerPolicy="no-referrer"
            onError={() =>
              failedPrimary ? setFailedFallback(true) : setFailedPrimary(true)
            }
          />
        )}
      </div>
      <div className="p-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium text-slate-900 truncate">
              {fileLabel(image.title)}
            </p>
            <p className="text-xs text-slate-500 truncate">{image.attribution}</p>
            {image.description && (
              <p className="text-xs text-slate-500 truncate">{image.description}</p>
            )}
          </div>
          <div className="flex shrink-0 gap-1">
            {onChange && (
              <button
                type="button"
                onClick={onChange}
                className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                Change
              </button>
            )}
            {onRemove && (
              <button
                type="button"
                onClick={onRemove}
                className="rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-700 transition-colors hover:bg-red-50"
              >
                Remove
              </button>
            )}
          </div>
        </div>
        {image.licenseUrl && (
          <a
            href={image.licenseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-blue-600 hover:text-blue-800 underline"
          >
            View license: {image.license}
          </a>
        )}
        {!image.licenseUrl && (
          <p className="text-xs text-slate-500">{image.license}</p>
        )}
      </div>
    </div>
  );
}

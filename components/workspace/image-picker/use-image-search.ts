"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { WikimediaImage } from "@/lib/validation/outline-schema";
import type { StockAvailability } from "@/lib/visuals/stock";
import {
  buildImageSearchSuggestions,
  dedupeImages,
  type ImageSearchContext,
  type WikimediaSearchResult,
} from "@/lib/visuals/wikimedia";
import {
  DISPLAY_LIMIT,
  readRecentSearches,
  rememberRecentSearch,
  persistRecentSearches,
  filterSearchValues,
} from "./search-history";

export type SearchField = "wikimedia" | "stock" | "google";
export type PickerTab = SearchField | "url";

interface ImageSearchOptions {
  projectId: string;
  activeTab: PickerTab;
  initialQuery?: string;
  searchContext?: ImageSearchContext;
}

/** Searches Wikimedia, stock, and Google images with one shared query. */
export function useImageSearch({
  projectId,
  activeTab,
  initialQuery,
  searchContext,
}: ImageSearchOptions) {
  const router = useRouter();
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

  const stockEnabled = Boolean(
    stockAvailability && (stockAvailability.pexels || stockAvailability.pixabay),
  );

  return {
    searchQuery,
    setSearchQuery,
    setIsEditingQuery,
    focusedSearchField,
    setFocusedSearchField,
    handleSearchBlur,
    recentMatches,
    keywordMatches,
    hasSuggestions,
    handleSuggestionPick,
    stockAvailability,
    stockEnabled,
    googleEnabled,
    wikimedia: {
      results,
      loading,
      error,
      searched: hasSearched,
      submit: handleWikimediaSearch,
      hasMore: nextOffset !== undefined,
      loadMore: handleLoadMore,
    },
    stock: {
      results: stockResults,
      loading: stockLoading,
      error: stockError,
      searched: stockSearched,
      submit: handleStockSearch,
    },
    google: {
      results: googleResults,
      loading: googleLoading,
      error: googleError,
      searched: googleSearched,
      submit: handleGoogleSearch,
    },
  };
}

export type ImageSearch = ReturnType<typeof useImageSearch>;

import { Spinner } from "@/components/ui/spinner";
import type { WikimediaImage } from "@/lib/validation/outline-schema";
import { ImageGrid } from "./image-grid";
import { SearchSuggestionsDropdown } from "./search-history";
import type { ImageSearch, SearchField } from "./use-image-search";

interface SearchPanelProps {
  search: ImageSearch;
  field: SearchField;
  source: {
    results: WikimediaImage[];
    loading: boolean;
    error: string | null;
    searched: boolean;
    submit: (event: React.FormEvent) => void;
    hasMore?: boolean;
    /** Set only for sources that return results in pages. */
    loadMore?: () => void;
  };
  placeholder: string;
  hint: string;
  noResults: string;
  prompt: string;
  selectedUrl: string | undefined;
  onToggle: (image: WikimediaImage) => void;
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-56 text-center text-slate-500">
      <svg className="w-12 h-12 mb-3 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
      <p className="text-sm max-w-xs">{message}</p>
    </div>
  );
}

/** The search box and results of one image source. */
export function SearchPanel({
  search: {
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
  },
  field,
  source,
  placeholder,
  hint,
  noResults,
  prompt,
  selectedUrl,
  onToggle,
}: SearchPanelProps) {
  const { results, loading, error, searched, hasMore, loadMore } = source;
  const paged = loadMore !== undefined;

  return (
    <div className="space-y-4">
      <form onSubmit={source.submit} className="flex gap-2">
        <div className="relative flex-1">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setIsEditingQuery(true);
            }}
            onFocus={() => {
              setFocusedSearchField(field);
              setIsEditingQuery(false);
            }}
            onBlur={(e) => handleSearchBlur(e, field)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setFocusedSearchField(null);
            }}
            placeholder={placeholder}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            disabled={loading}
            role="combobox"
            aria-autocomplete="list"
            aria-controls="image-search-suggestions"
            aria-expanded={
              focusedSearchField === field && hasSuggestions
            }
          />
          {focusedSearchField === field && hasSuggestions && (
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
          className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
        >
          {loading && (!paged || results.length === 0) ? <Spinner className="h-4 w-4" /> : "Search"}
        </button>
      </form>
      <p className="text-xs text-slate-500">
        {hint}
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}

      {results.length > 0 && (
        <ImageGrid
          images={results}
          selectedUrl={selectedUrl}
          onToggle={onToggle}
        />
      )}

      {loading && !paged && results.length === 0 && (
        <div className="flex justify-center py-8">
          <Spinner className="h-6 w-6" />
        </div>
      )}

      {loading && paged && results.length > 0 && (
        <div className="flex justify-center py-3">
          <Spinner className="h-5 w-5" />
        </div>
      )}

      {!loading && searched && results.length === 0 && !error &&
        <EmptyState message={noResults} />}

      {!searched && results.length === 0 &&
        <EmptyState message={prompt} />}

      {hasMore && results.length > 0 && (
        <button
          type="button"
          onClick={loadMore}
          disabled={loading}
          className="w-full rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed"
        >
          {loading ? <Spinner className="h-4 w-4 mx-auto" /> : "Load more images"}
        </button>
      )}
    </div>
  );
}

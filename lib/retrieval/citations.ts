import type { Citation } from "@/lib/validation/outline-schema";

/**
 * Minimal chunk shape needed for citation matching. `RetrievedChunk` is
 * structurally compatible, and Firestore documents can be mapped into it.
 */
export interface CitationChunk {
  chunkId?: string;
  sourceId: string;
  location: Citation["location"];
  headingPath: string[];
  text: string;
}

export interface CitationPassage {
  citation: Citation;
  chunk: CitationChunk;
  score: number;
}

export const PAGE_TOLERANCE = 2;
const TIMESTAMP_TOLERANCE_SECONDS = 30;
const CLEAR_SLIDE_CITATIONS = 6;

function normalizeUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.hostname.toLowerCase()}${url.pathname.replace(/\/+$/, "")}${url.search}`;
  } catch {
    return value.trim().toLowerCase();
  }
}

/**
 * Scores how well a stored chunk location answers a citation. A score of zero
 * means the chunk is not evidence for that citation.
 */
export function locationMatchScore(
  chunkLocation: Citation["location"],
  citationLocation: Citation["location"],
): number {
  if (chunkLocation.kind !== citationLocation.kind) return 0;

  if (chunkLocation.kind === "page" && citationLocation.kind === "page") {
    const difference = Math.abs(chunkLocation.page - citationLocation.page);
    if (difference === 0) return 100;
    if (difference <= PAGE_TOLERANCE) return 60 - difference * 20;
    return 0;
  }

  if (
    chunkLocation.kind === "timestamp" &&
    citationLocation.kind === "timestamp"
  ) {
    const difference = Math.abs(
      chunkLocation.seconds - citationLocation.seconds,
    );
    if (difference === 0) return 100;
    if (difference <= TIMESTAMP_TOLERANCE_SECONDS) {
      return Math.max(20, 60 - difference * 2);
    }
    return 0;
  }

  if (chunkLocation.kind === "url" && citationLocation.kind === "url") {
    if (normalizeUrl(chunkLocation.url) === normalizeUrl(citationLocation.url)) {
      return 100;
    }
    return 0;
  }

  return 0;
}

function headingMatchScore(
  chunkHeadingPath: string[],
  citationHeadingPath: string[],
): number {
  let shared = 0;
  for (let index = 0; index < citationHeadingPath.length; index += 1) {
    if (chunkHeadingPath[index] !== citationHeadingPath[index]) break;
    shared += 1;
  }
  return shared * 5;
}

export function citationKey(citation: Citation): string {
  const location = citation.location;
  const suffix =
    location.kind === "page"
      ? `page:${location.page}`
      : location.kind === "timestamp"
        ? `timestamp:${location.seconds}`
        : `url:${normalizeUrl(location.url)}`;

  return `${citation.sourceId}|${suffix}`;
}

/**
 * Picks the stored chunk that best supports each citation. Results preserve
 * citation order and never include the same chunk twice.
 */
export function selectPassagesForCitations(
  citations: Citation[],
  chunks: CitationChunk[],
  options: { maxPerCitation?: number; maxTotal?: number } = {},
): CitationPassage[] {
  const maxPerCitation = options.maxPerCitation ?? 1;
  const maxTotal = options.maxTotal ?? CLEAR_SLIDE_CITATIONS;
  const selected: CitationPassage[] = [];
  const usedChunks = new Set<number>();

  for (const citation of citations) {
    if (selected.length >= maxTotal) break;

    const candidates: Array<{
      chunk: CitationChunk;
      index: number;
      score: number;
    }> = [];

    for (const [index, chunk] of chunks.entries()) {
      if (usedChunks.has(index)) continue;
      if (chunk.sourceId !== citation.sourceId) continue;

      const locationScore = locationMatchScore(
        chunk.location,
        citation.location,
      );
      if (locationScore === 0) continue;

      candidates.push({
        chunk,
        index,
        score:
          locationScore +
          headingMatchScore(chunk.headingPath, citation.headingPath),
      });
    }

    candidates.sort((left, right) => right.score - left.score);

    for (const candidate of candidates.slice(0, maxPerCitation)) {
      if (selected.length >= maxTotal) break;
      usedChunks.add(candidate.index);
      selected.push({
        citation,
        chunk: candidate.chunk,
        score: candidate.score,
      });
    }
  }

  return selected;
}

/**
 * Keeps only citations that can be tied to a retrieved passage and replaces
 * their location with the stored chunk's exact location. When the model
 * returns no usable citations, fall back to the passages themselves, then to
 * the slide's existing citations.
 */
export function reconcileCitations(
  candidates: Citation[],
  chunks: CitationChunk[],
  fallback: Citation[] = [],
  maxCitations: number = CLEAR_SLIDE_CITATIONS,
): Citation[] {
  const reconciled: Citation[] = [];
  const seen = new Set<string>();

  const push = (citation: Citation) => {
    if (reconciled.length >= maxCitations) return;
    const key = citationKey(citation);
    if (seen.has(key)) return;
    seen.add(key);
    reconciled.push(citation);
  };

  for (const candidate of candidates) {
    let best: { chunk: CitationChunk; score: number } | null = null;

    for (const chunk of chunks) {
      if (chunk.sourceId !== candidate.sourceId) continue;

      const locationScore = locationMatchScore(
        chunk.location,
        candidate.location,
      );
      if (locationScore === 0) continue;

      const score =
        locationScore +
        headingMatchScore(chunk.headingPath, candidate.headingPath);
      if (!best || score > best.score) {
        best = { chunk, score };
      }
    }

    if (!best) continue;

    push({
      sourceId: best.chunk.sourceId,
      location: best.chunk.location,
      headingPath:
        candidate.headingPath.length > 0
          ? candidate.headingPath
          : best.chunk.headingPath,
    });
  }

  if (reconciled.length > 0) return reconciled;

  for (const chunk of chunks) {
    push({
      sourceId: chunk.sourceId,
      location: chunk.location,
      headingPath: chunk.headingPath,
    });
  }

  if (reconciled.length > 0) return reconciled;

  for (const citation of fallback) {
    push(citation);
  }

  return reconciled;
}

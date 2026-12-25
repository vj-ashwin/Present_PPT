import "server-only";

import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/firebase/api-auth";
import { attachDisplayUrls } from "@/lib/images/slide-image-storage";
import {
  type ActiveDeckRecord,
  DeckConflictError,
  readRevision,
} from "@/lib/projects/deck-store";
import { errorBody } from "@/lib/api/error-body";
import { toIsoString } from "@/lib/outline/store";
import { readDeckSlideCount } from "@/lib/projects/deck-summary";
import { listVersions } from "@/lib/projects/versions";
import { SlideDeckSchema, type SlideDeck } from "@/lib/validation/slide-schema";

export type RouteContext = {
  params: Promise<{ projectId: string }>;
};

/** Seconds; keep equal to `maxDuration` in route.ts, which must be a literal. */
export const SLIDES_MAX_DURATION = 300;

export const ACTIVE_DECK_ID = "active";

interface DeckVersionSummary {
  versionId: string;
  title: string;
  slideCount: number;
  createdAt: string;
  generationProvider: string | null;
  generationModel: string | null;
}

export async function loadActiveDeck(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<{ versionId: string; data: Record<string, unknown> } | null> {
  const snapshot = await projectRef
    .collection("decks")
    .doc(ACTIVE_DECK_ID)
    .get();
  if (!snapshot.exists) return null;
  const data = snapshot.data() ?? {};
  const versionId =
    typeof data.versionId === "string" && data.versionId.trim()
      ? data.versionId
      : ACTIVE_DECK_ID;
  return { versionId, data };
}

export async function loadDeckHistory(
  projectRef: FirebaseFirestore.DocumentReference,
  options?: { prune?: boolean },
): Promise<DeckVersionSummary[]> {
  // The progress document has no createdAt, so ordering by it excludes it.
  const versions = await listVersions(projectRef, "decks", options);
  return versions.map(({ id, data }) => ({
    versionId: id,
    title: typeof data.title === "string" ? data.title : "Untitled deck",
    slideCount: readDeckSlideCount(data),
    createdAt: toIsoString(data.createdAt) ?? "",
    generationProvider:
      typeof data.generationProvider === "string"
        ? data.generationProvider
        : null,
    generationModel:
      typeof data.generationModel === "string" ? data.generationModel : null,
  }));
}

export function serializeDeckResponse(
  deck: SlideDeck,
  versionId: string,
  raw: Record<string, unknown>,
  updatedAt = new Date().toISOString(),
): Record<string, unknown> {
  return {
    ...deck,
    versionId,
    revision: readRevision(raw),
    createdAt: toIsoString(raw.createdAt) ?? updatedAt,
    updatedAt,
    generationProvider:
      typeof raw.generationProvider === "string"
        ? raw.generationProvider
        : null,
    generationModel:
      typeof raw.generationModel === "string" ? raw.generationModel : null,
  };
}

export function slidesErrorResponse(error: unknown): NextResponse {
  if (error instanceof DeckConflictError) {
    return NextResponse.json(
      errorBody(409, error.message, {
        code: error.code,
        revision: error.revision,
      }),
      { status: 409 },
    );
  }
  // Shared handler maps busy providers to 503 and invalid keys to 400 with one
  // structured log line instead of dumping stacks or leaking raw failures.
  return errorResponse(error);
}

export function serializeStored(
  record: ActiveDeckRecord,
): Record<string, unknown> {
  return serializeDeckResponse(
    SlideDeckSchema.parse(record.data),
    record.versionId,
    record.data,
  );
}

export function deckResponse(
  record: ActiveDeckRecord,
  message: string,
): NextResponse {
  return NextResponse.json(
    { deck: serializeStored(record), message },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function loadValidatedActiveDeck(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<{
  versionId: string;
  raw: Record<string, unknown>;
  deck: SlideDeck;
} | null> {
  const active = await loadActiveDeck(projectRef);
  if (!active) return null;

  const parsed = SlideDeckSchema.safeParse(active.data);
  if (!parsed.success) {
    throw new ApiError(
      "The active deck is invalid. Generate it again before editing.",
      422,
    );
  }

  return {
    versionId: active.versionId,
    raw: active.data,
    deck: {
      ...active.data,
      ...parsed.data,
      versionId: active.versionId,
    } as SlideDeck,
  };
}

/**
 * Adds short-lived Storage read URLs to the deck in a response. Signed URLs
 * expire, so they are generated per request and never written to Firestore.
 */
export async function withDisplayUrls(
  response: NextResponse,
  projectId: string,
): Promise<NextResponse> {
  if (!response.ok) return response;

  try {
    const body = (await response.clone().json()) as Record<string, unknown>;
    const deck = body.deck as { slides?: unknown } | null | undefined;
    if (
      !deck ||
      !Array.isArray(deck.slides) ||
      !deck.slides.some(
        (slide) => slide && typeof slide === "object" && "storedImage" in slide,
      )
    ) {
      return response;
    }

    const enriched = await attachDisplayUrls(
      projectId,
      deck as unknown as SlideDeck,
    );
    return NextResponse.json(
      { ...body, deck: enriched },
      { status: response.status, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "slide_display_url_failed",
        errorName: error instanceof Error ? error.name : typeof error,
      }),
    );
    return response;
  }
}

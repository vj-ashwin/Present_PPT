import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { ApiError, requireUserId } from "@/lib/firebase/api-auth";
import { getProjectRef } from "@/lib/outline/store";
import {
  getChunksForCitations,
  type RetrievedChunk,
} from "@/lib/retrieval/vector";
import { selectPassagesForCitations } from "@/lib/retrieval/citations";
import { SlideDeckSchema } from "@/lib/validation/slide-schema";
import {
  type RouteContext,
  loadActiveDeck,
  loadDeckHistory,
  loadValidatedActiveDeck,
  serializeDeckResponse,
  slidesErrorResponse,
} from "./deck-responses";
import { loadSlideProgress } from "./generation-progress";

interface SourcePassageResponse {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceType: string | null;
  location: RetrievedChunk["location"];
  headingPath: string[];
  text: string;
}

export async function getHandler(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);

    if (request.nextUrl.searchParams.get("progress") === "1") {
      return NextResponse.json(
        { progress: await loadSlideProgress(projectRef) },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const slideId = request.nextUrl.searchParams.get("slideId");
    if (slideId) {
      const active = await loadValidatedActiveDeck(projectRef);
      if (!active) {
        throw new ApiError("No active deck found. Generate one first.", 404);
      }

      const slide = active.deck.slides.find(
        (candidate) => candidate.id === slideId,
      );
      if (!slide) {
        throw new ApiError("Slide not found in the active deck.", 404);
      }

      const sourceIds = [
        ...new Set(slide.citations.map((citation) => citation.sourceId)),
      ];

      const chunks =
        sourceIds.length > 0
          ? await getChunksForCitations(uid, projectId, slide.citations)
          : [];

      const selected = selectPassagesForCitations(slide.citations, chunks, {
        maxPerCitation: 1,
        maxTotal: 8,
      }).map((match) => match.chunk as RetrievedChunk);

      const sourceMeta = new Map<
        string,
        { name: string; type: string | null }
      >();
      await Promise.all(
        sourceIds.map(async (sourceId) => {
          const snapshot = await projectRef
            .collection("sources")
            .doc(sourceId)
            .get();
          const data = snapshot.data();
          sourceMeta.set(sourceId, {
            name:
              typeof data?.name === "string" && data.name.trim()
                ? data.name
                : "Source",
            type: typeof data?.type === "string" ? data.type : null,
          });
        }),
      );

      const passages: SourcePassageResponse[] = selected.map((chunk) => ({
        id: chunk.chunkId,
        sourceId: chunk.sourceId,
        sourceName: sourceMeta.get(chunk.sourceId)?.name ?? "Source",
        sourceType: sourceMeta.get(chunk.sourceId)?.type ?? null,
        location: chunk.location,
        headingPath: chunk.headingPath,
        text: chunk.text,
      }));

      return NextResponse.json(
        { passages },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const active = await loadActiveDeck(projectRef);

    if (active) {
      const parsed = SlideDeckSchema.safeParse(active.data);
      if (!parsed.success) {
        throw new ApiError(
          "The active deck is invalid. Generate it again.",
          422,
        );
      }
    }

    const history = await loadDeckHistory(projectRef);

    return NextResponse.json(
      {
        deck: active
          ? serializeDeckResponse(
              SlideDeckSchema.parse(active.data),
              active.versionId,
              active.data,
            )
          : null,
        history,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return slidesErrorResponse(error);
  }
}

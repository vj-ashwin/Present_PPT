import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import {
  ApiError,
  errorResponse,
  requireUserId,
  requireVerifiedToken,
} from "@/lib/firebase/api-auth";
import { refundQuota, reserveQuota } from "@/lib/auth/quota";
import { getAdminDb } from "@/lib/firebase/admin";
import { stripUndefined } from "@/lib/firebase/strip-undefined";
import {
  OutlineSchema,
  WikimediaImageSchema,
  type Outline,
  type SlideOutline,
  type MermaidDiagram,
} from "@/lib/validation/outline-schema";
import {
  generateMermaidDiagram,
  validateMermaidSyntax,
  pickDiagramType,
  toSchemaDiagram,
} from "@/lib/visuals/mermaid";
import { searchImages, buildImageSearchQuery } from "@/lib/visuals/wikimedia";
import { createGenerationDeadline } from "@/lib/generation/deadline";
import { getRequestId } from "@/lib/api/request-id";
import {
  enabledStockProviders,
  getStockAvailability,
  searchStockImages,
} from "@/lib/visuals/stock";

import {
  isGoogleImageSearchEnabled,
  readCachedGoogleImages,
  searchGoogleImages,
  SerpApiError,
} from "@/lib/visuals/serpapi";
import { reserveSerpSearch } from "@/lib/visuals/serp-quota";

export const maxDuration = 60;

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

const ACTIVE_OUTLINE_ID = "active";
const MAX_IMAGE_LIMIT = 24;

async function getProjectRef(uid: string, projectId: string) {
  const db = getAdminDb();
  const projectRef = db
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);

  const projectSnap = await projectRef.get();
  if (!projectSnap.exists) {
    throw new ApiError("Project not found.", 404);
  }

  return projectRef;
}

async function loadActiveOutline(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<{
  id: string;
  data: Outline;
  raw: Record<string, unknown>;
} | null> {
  const snapshot = await projectRef
    .collection("outlines")
    .doc(ACTIVE_OUTLINE_ID)
    .get();

  if (!snapshot.exists) {
    return null;
  }

  const rawData = snapshot.data() as Record<string, unknown>;
  const dataId =
    typeof rawData.id === "string" && rawData.id.trim()
      ? rawData.id
      : ACTIVE_OUTLINE_ID;

  // Pick schema fields explicitly so document metadata never reaches validation.
  const parsed = OutlineSchema.safeParse({
    title: rawData.title,
    learningObjectives: rawData.learningObjectives,
    slides: rawData.slides,
  });
  if (!parsed.success) {
    return null;
  }

  return { id: dataId, data: parsed.data, raw: rawData };
}

async function saveOutline(
  projectRef: FirebaseFirestore.DocumentReference,
  outline: Outline,
  outlineId: string,
  raw: Record<string, unknown>,
): Promise<void> {
  const db = getAdminDb();
  const batch = db.batch();

  // Preserve document metadata (approved, createdAt, generation provider) while
  // replacing only the validated outline fields.
  const outlineDoc = {
    ...stripUndefined({ ...raw, ...outline, id: outlineId }),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (outlineId !== ACTIVE_OUTLINE_ID) {
    batch.set(projectRef.collection("outlines").doc(outlineId), outlineDoc);
  }
  batch.set(projectRef.collection("outlines").doc(ACTIVE_OUTLINE_ID), outlineDoc);

  await batch.commit();
}

function parseLimit(value: string | null): number {
  const parsed = Number.parseInt(value ?? "12", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 12;
  return Math.min(parsed, MAX_IMAGE_LIMIT);
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { searchParams } = new URL(request.url);

    const action = searchParams.get("action");

    if (action === "image-sources") {
      return NextResponse.json(
        {
          stock: getStockAvailability(),
          stockProviders: enabledStockProviders(),
          google: isGoogleImageSearchEnabled(),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "search-images") {
      const query = searchParams.get("q");
      if (!query) {
        throw new ApiError("Query parameter 'q' is required for image search.", 400);
      }

      const limit = parseLimit(searchParams.get("limit"));
      const offset = Math.max(
        0,
        Number.parseInt(searchParams.get("offset") ?? "0", 10) || 0,
      );

      const results = await searchImages(query, limit, offset);

      return NextResponse.json(
        { results },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "search-google") {
      const query = searchParams.get("q")?.trim();
      if (!query) {
        throw new ApiError("Query parameter 'q' is required for Google image search.", 400);
      }
      if (!isGoogleImageSearchEnabled()) {
        throw new ApiError("Google image search is not configured.", 400);
      }

      const limit = parseLimit(searchParams.get("limit"));
      // Cached repeats are free; only a real SerpApi call counts toward the cap.
      let refund: (() => Promise<void>) | null = null;
      if (!readCachedGoogleImages(query, limit)) {
        refund = await reserveSerpSearch(uid);
      }

      try {
        const results = await searchGoogleImages(query, limit);
        return NextResponse.json(
          { results },
          { headers: { "Cache-Control": "no-store" } },
        );
      } catch (error) {
        if (refund) await refund().catch(() => undefined);
        if (error instanceof SerpApiError) {
          throw new ApiError(error.message, 502);
        }
        throw error;
      }
    }

    if (action === "search-stock") {
      const query = searchParams.get("q");
      if (!query) {
        throw new ApiError("Query parameter 'q' is required for stock search.", 400);
      }
      if (enabledStockProviders().length === 0) {
        throw new ApiError(
          "No stock photo provider is configured. Add PEXELS_API_KEY or PIXABAY_API_KEY.",
          400,
        );
      }

      const limit = parseLimit(searchParams.get("limit"));
      const results = await searchStockImages(query, limit);

      return NextResponse.json(
        { results },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const { projectId } = await context.params;
    const projectRef = await getProjectRef(uid, projectId);
    const active = await loadActiveOutline(projectRef);

    if (!active) {
      return NextResponse.json(
        { visuals: {} },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const visuals: Record<
      string,
      { mermaid?: { type: string; code: string; caption?: string }; image?: unknown }
    > = {};
    for (const slide of active.data.slides) {
      if (slide.mermaidDiagram) {
        visuals[slide.id] = { mermaid: slide.mermaidDiagram };
      }
      if (slide.image) {
        visuals[slide.id] = { ...visuals[slide.id], image: slide.image };
      }
    }

    return NextResponse.json(
      { visuals, outlineId: active.id },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  let aiCallUid: string | null = null;
  let shouldRefundAiCall = false;
  let requestId: string | undefined;

  try {
    const token = await requireVerifiedToken(request);
    const uid = token.uid;
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);
    const active = await loadActiveOutline(projectRef);

    if (!active) {
      throw new ApiError("No active outline found. Generate one first.", 404);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const payload = body as Record<string, unknown>;
    const action = typeof payload.action === "string" ? payload.action : "";
    const slideId = typeof payload.slideId === "string" ? payload.slideId : "";

    if (!slideId && action !== "search-images" && action !== "search-stock") {
      throw new ApiError("slideId is required.", 400);
    }

    const slideIndex = active.data.slides.findIndex((s) => s.id === slideId);
    if (slideIndex === -1 && action !== "search-images" && action !== "search-stock") {
      throw new ApiError("Slide not found in outline.", 404);
    }

    const updatedSlides = [...active.data.slides];

    if (action === "search-images") {
      const slide =
        slideIndex >= 0 ? updatedSlides[slideIndex] : updatedSlides[0];
      const query =
        typeof payload.query === "string" && payload.query.trim()
          ? payload.query
          : buildImageSearchQuery(slide);
      if (!query) {
        throw new ApiError("Provide a search query.", 400);
      }

      const limit =
        typeof payload.limit === "number" ? Math.min(payload.limit, MAX_IMAGE_LIMIT) : 12;
      const offset =
        typeof payload.offset === "number" ? Math.max(0, payload.offset) : 0;

      const results = await searchImages(query, limit, offset);

      return NextResponse.json(
        { results },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "search-stock") {
      const query = typeof payload.query === "string" ? payload.query.trim() : "";
      if (!query) {
        throw new ApiError("Provide a search query.", 400);
      }
      if (enabledStockProviders().length === 0) {
        throw new ApiError(
          "No stock photo provider is configured. Add PEXELS_API_KEY or PIXABAY_API_KEY.",
          400,
        );
      }

      const limit =
        typeof payload.limit === "number" ? Math.min(payload.limit, MAX_IMAGE_LIMIT) : 12;
      const results = await searchStockImages(query, limit);

      return NextResponse.json(
        { results },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const slide = updatedSlides[slideIndex];

    if (action === "generate-mermaid") {
      const manualCode =
        typeof payload.mermaidCode === "string" ? payload.mermaidCode.trim() : "";
      const manualType =
        typeof payload.mermaidType === "string" ? payload.mermaidType : "";

      let diagram: MermaidDiagram;

      if (manualCode) {
        // Manual diagrams do not call an AI provider and must not spend credit.
        const type = (manualType ||
          pickDiagramType(
            slide.layoutType,
            slide.title,
            slide.keyPoints,
          )) as MermaidDiagram["type"];
        const validation = validateMermaidSyntax(manualCode);
        if (!validation.valid) {
          throw new ApiError(
            `Provided Mermaid code has invalid syntax: ${validation.error}`,
            400,
          );
        }
        diagram = { type, code: manualCode, caption: `${slide.title} diagram` };
      } else {
        requestId = getRequestId(request);
        const deadlineAt = createGenerationDeadline(maxDuration, "visuals");
        const reservation = await reserveQuota(uid, token, "aiCall");
        aiCallUid = uid;
        shouldRefundAiCall = reservation?.status !== "bypassed";

        const generated = await generateMermaidDiagram(slide, undefined, {
          uid,
          deadlineAt,
          requestId,
        });
        diagram = toSchemaDiagram(generated);
        const validation = validateMermaidSyntax(diagram.code);
        if (!validation.valid) {
          throw new ApiError(
            `Generated diagram has invalid syntax: ${validation.error}`,
            400,
          );
        }
      }

      updatedSlides[slideIndex] = {
        ...slide,
        mermaidDiagram: diagram,
      };
    } else if (action === "attach-image") {
      const parsedImage = WikimediaImageSchema.safeParse(payload.image);
      if (!parsedImage.success) {
        const details = parsedImage.error.issues
          .map((issue) => `${issue.path.join(".") || "image"}: ${issue.message}`)
          .join("; ");
        throw new ApiError(`Image metadata is invalid: ${details}`, 400);
      }

      updatedSlides[slideIndex] = {
        ...slide,
        image: parsedImage.data,
      };
    } else if (action === "remove-visual") {
      const visualType = typeof payload.visualType === "string" ? payload.visualType : "";
      if (visualType !== "mermaid" && visualType !== "image" && visualType !== "both") {
        throw new ApiError(
          "visualType must be 'mermaid', 'image', or 'both'.",
          400,
        );
      }

      const nextSlide: SlideOutline = { ...slide };
      if (visualType === "mermaid" || visualType === "both") {
        delete nextSlide.mermaidDiagram;
      }
      if (visualType === "image" || visualType === "both") {
        delete nextSlide.image;
      }
      updatedSlides[slideIndex] = nextSlide;
    } else {
      throw new ApiError(
        "Unknown action. Use 'generate-mermaid', 'attach-image', 'search-images', 'search-stock', or 'remove-visual'.",
        400,
      );
    }

    const updatedOutline: Outline = {
      ...active.data,
      slides: updatedSlides,
    };

    await saveOutline(projectRef, updatedOutline, active.id, active.raw);

    return NextResponse.json(
      { outline: updatedOutline, message: "Visual updated successfully." },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (shouldRefundAiCall && aiCallUid) {
      try {
        await refundQuota(aiCallUid, "aiCall");
      } catch (refundError) {
        console.error(
          JSON.stringify({
            event: "quota_refund_failed",
            action: "aiCall",
            requestId: requestId ?? null,
            errorName:
              refundError instanceof Error ? refundError.name : typeof refundError,
          }),
        );
      }
    }
    return errorResponse(error);
  }
}

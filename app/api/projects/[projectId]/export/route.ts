import { NextResponse, type NextRequest } from "next/server";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildPptxBuffer } from "@/lib/export/pptx";
import { loadActiveDeck } from "@/lib/projects/deck-store";
import type { SlideDeck, Slide } from "@/lib/validation/slide-schema";
import { resolveSlideTheme } from "@/lib/design/slide-themes";
import type { SlideTheme } from "@/lib/validation/theme-schema";

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

// Image fetching with retry logic (mirrors image-proxy route)
const USER_AGENT = "Present_PPT/1.0 (https://github.com/vj-ashwin/Present_PPT; educational use)";
const MAX_ATTEMPTS = 4;

// Auto-fill missing photos as a safety net during export. Slide generation
// already adds diagrams, but a diagram added here would have no client-side
// PNG and would reach PowerPoint as a blank pane. Bullets use the full content
// width when no photo can be fetched, so export stays complete either way.
async function autoFillSlideVisualsForExport(
  deck: SlideDeck,
): Promise<SlideDeck> {
  const { findAutoFillImage } = await import("@/lib/visuals/auto-fill");
  const slidesWithVisuals: Slide[] = [];

  for (const slide of deck.slides) {
    // Never re-add a visual the teacher explicitly removed; `visualAutoFilled`
    // survives the removal so the export safety net knows to leave it alone.
    if (slide.image || slide.mermaidCode || slide.visualAutoFilled) {
      slidesWithVisuals.push(slide);
      continue;
    }

    if (slide.layout === "Title" || slide.layout === "ComparisonTable") {
      slidesWithVisuals.push(slide);
      continue;
    }

    try {
      const image = await findAutoFillImage(slide);

      if (!image) {
        slidesWithVisuals.push(slide);
        continue;
      }

      slidesWithVisuals.push({
        ...slide,
        image,
        suggestedVisual: undefined,
      });
    } catch (error) {
      console.warn(`Failed to auto-fill visual for slide ${slide.id}:`, error);
      slidesWithVisuals.push(slide);
    }
  }

  return { ...deck, slides: slidesWithVisuals };
}

interface FetchedImage {
  base64: string;
  contentType: string;
}

async function fetchImageWithRetry(url: string): Promise<FetchedImage | null> {
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "image/*",
  };

  // Add referer for Pixabay
  try {
    const urlObj = new URL(url);
    if (["pixabay.com", "www.pixabay.com", "cdn.pixabay.com"].includes(urlObj.hostname.toLowerCase())) {
      headers.Referer = "https://pixabay.com/";
    }
  } catch {
    // Ignore URL parsing errors
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, { headers, cache: "no-store" });
      const contentType = response.headers.get("content-type") ?? "";

      if (response.ok && contentType.toLowerCase().startsWith("image/")) {
        const declaredLength = Number(response.headers.get("content-length") ?? 0);
        if (declaredLength > 8 * 1024 * 1024) return null;

        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > 8 * 1024 * 1024) return null;

        const base64 = Buffer.from(bytes).toString("base64");
        return { base64, contentType };
      }

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable) return null;
    } catch {
      // Network failures are retried below
    }

    if (attempt < MAX_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }

  return null;
}

async function fetchSlideImages(
  deck: SlideDeck
): Promise<Record<string, { base64: string; contentType: string }>> {
  const result: Record<string, { base64: string; contentType: string }> = {};

  for (const slide of deck.slides) {
    if (!slide.image) continue;

    // Pixabay's full-size URL can expire while the thumbnail stays valid.
    // Try the primary URL first, then fall back to the thumbnail.
    const fetched =
      (slide.image.url
        ? await fetchImageWithRetry(slide.image.url)
        : null) ??
      (slide.image.thumbnailUrl
        ? await fetchImageWithRetry(slide.image.thumbnailUrl)
        : null);

    if (fetched) {
      result[slide.id] = fetched;
    }
  }

  return result;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("The request body must be valid JSON.", 400);
    }

    const { mermaidPngDataUrls = {} } = body as {
      mermaidPngDataUrls?: Record<string, string>;
    };

    // Load the active deck from the project
    const deck = await loadActiveDeck(uid, projectId);
    if (!deck) {
      throw new ApiError("No slide deck found for this project.", 404);
    }

    // Load the project to get the theme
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

    const projectData = projectSnap.data() ?? {};
    const themeId = typeof projectData.slideThemeId === "string" ? projectData.slideThemeId : null;
    const customTheme = projectData.customSlideTheme as SlideTheme | null | undefined;
    const theme = resolveSlideTheme(themeId, customTheme);

    // Auto-fill missing visuals as a safety net
    const deckWithVisuals = await autoFillSlideVisualsForExport(deck as SlideDeck);

    // Fetch all slide images
    const slideImages = await fetchSlideImages(deckWithVisuals as SlideDeck);

    // Build the PPTX buffer
    const nodeBuffer = await buildPptxBuffer({
      deck: deckWithVisuals as SlideDeck,
      theme,
      mermaidPngDataUrls,
      slideImages,
    });

    // Convert Node.js Buffer to ArrayBuffer for NextResponse
    const arrayBuffer = nodeBuffer.buffer.slice(
      nodeBuffer.byteOffset,
      nodeBuffer.byteOffset + nodeBuffer.byteLength,
    ) as ArrayBuffer;

    // Sanitize filename
    const safeTitle = deck.title.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").trim().slice(0, 180);
    const filename = `${safeTitle || "lecture-deck"}.pptx`;

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(arrayBuffer.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
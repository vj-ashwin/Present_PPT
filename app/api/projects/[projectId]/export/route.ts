import { NextResponse, type NextRequest } from "next/server";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildPptxBuffer } from "@/lib/export/pptx";
import { loadActiveDeck } from "@/lib/projects/deck-store";
import type { SlideDeck } from "@/lib/validation/slide-schema";
import { resolveSlideTheme } from "@/lib/design/slide-themes";
import type { SlideTheme } from "@/lib/validation/theme-schema";

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

// Image fetching with retry logic (mirrors image-proxy route)
const USER_AGENT = "Present_PPT/1.0 (https://github.com/vj-ashwin/Present_PPT; educational use)";
const MAX_ATTEMPTS = 4;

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
    if (slide.image?.url) {
      const fetched = await fetchImageWithRetry(slide.image.url);
      if (fetched) {
        result[slide.id] = fetched;
      }
    }
    // Also check thumbnailUrl as fallback
    else if (slide.image?.thumbnailUrl) {
      const fetched = await fetchImageWithRetry(slide.image.thumbnailUrl);
      if (fetched) {
        result[slide.id] = fetched;
      }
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

    // Fetch all slide images
    const slideImages = await fetchSlideImages(deck as SlideDeck);

    // Build the PPTX buffer
    const nodeBuffer = await buildPptxBuffer({
      deck: deck as SlideDeck,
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

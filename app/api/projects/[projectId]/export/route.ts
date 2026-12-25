import { logActivity } from "@/lib/admin/logs";
import { z } from "zod";
import { NextResponse, type NextRequest } from "next/server";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildPptxBuffer } from "@/lib/export/pptx";
import {
  exportDownloadUrl,
  isExportArchiveEnabled,
  MAX_DIRECT_EXPORT_BYTES,
  storeExport,
} from "@/lib/export/export-storage";
import { mapLimit } from "@/lib/async/map-limit";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { isSupabaseConfigured } from "@/lib/storage/supabase";
import { loadSlideImages } from "@/lib/export/load-slide-images";
import { loadActiveDeck } from "@/lib/projects/deck-store";
import type { SlideDeck, Slide } from "@/lib/validation/slide-schema";
import { resolveSlideTheme } from "@/lib/design/slide-themes";
import { SlideThemeSchema } from "@/lib/validation/theme-schema";

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

// Auto-fill missing photos as a safety net during export. Slide generation
// already adds diagrams, but a diagram added here would have no client-side
// PNG and would reach PowerPoint as a blank pane. Bullets use the full content
// width when no photo can be fetched, so export stays complete either way.
async function autoFillSlideVisualsForExport(
  deck: SlideDeck,
): Promise<SlideDeck> {
  const { findAutoFillImage } = await import("@/lib/visuals/auto-fill");
  const slides = await mapLimit(deck.slides, 4, async (slide): Promise<Slide> => {
    // Never re-add a visual the teacher explicitly removed; `visualAutoFilled`
    // survives the removal so the export safety net knows to leave it alone.
    if (
      slide.image ||
      slide.storedImage ||
      slide.mermaidCode ||
      slide.visualAutoFilled ||
      slide.layout === "Title" ||
      slide.layout === "ComparisonTable"
    ) {
      return slide;
    }

    try {
      const image = await findAutoFillImage(slide);
      return image ? { ...slide, image, suggestedVisual: undefined } : slide;
    } catch (error) {
      console.warn(`Failed to auto-fill visual for slide ${slide.id}:`, error);
      return slide;
    }
  });

  return { ...deck, slides };
}

const PNG_DATA_URL = /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/;

const exportRequestSchema = z.object({
  mermaidPngDataUrls: z
    .record(
      z.string().min(1).max(200),
      z
        .string()
        .max(4 * 1024 * 1024, "A diagram image is too large.")
        .regex(PNG_DATA_URL, "Diagrams must be PNG images."),
    )
    .refine((value) => Object.keys(value).length <= 40, "Too many diagrams.")
    .default({}),
});

/** Header values must be Latin-1; the full name travels in `filename*`. */
function asciiFilename(filename: string): string {
  return filename.replace(/[^\x20-\x7e]/g, "_");
}

export const maxDuration = 60;

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request, { checkRevoked: true });
    enforceRateLimit("export", uid);
    const { projectId } = await context.params;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("The request body must be valid JSON.", 400);
    }

    const parsedBody = exportRequestSchema.safeParse(body);
    if (!parsedBody.success) {
      throw new ApiError(
        parsedBody.error.issues[0]?.message ?? "Invalid export request.",
        400,
      );
    }

    // Load the active deck from the project
    const deck = await loadActiveDeck(uid, projectId);
    if (!deck) {
      throw new ApiError("No slide deck found for this project.", 404);
    }

    const slideIds = new Set(deck.slides.map((slide) => slide.id));
    const mermaidPngDataUrls = Object.fromEntries(
      Object.entries(parsedBody.data.mermaidPngDataUrls).filter(([id]) =>
        slideIds.has(id),
      ),
    );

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
    const customTheme = SlideThemeSchema.safeParse(projectData.customSlideTheme);
    const theme = resolveSlideTheme(
      themeId,
      customTheme.success ? customTheme.data : null,
    );

    // Auto-fill missing visuals as a safety net
    const deckWithVisuals = await autoFillSlideVisualsForExport(deck as SlideDeck);

    // Load every image the shared resolver picked; failures become warnings.
    const { images: slideImages, warnings } = await loadSlideImages(
      projectId,
      deckWithVisuals as SlideDeck,
      new Set(Object.keys(mermaidPngDataUrls)),
    );

    const sourcesSnap = await projectRef.collection("sources").get();
    const sourceTitles: Record<string, string> = {};
    for (const doc of sourcesSnap.docs) {
      const name = doc.data().name;
      if (typeof name === "string" && name.trim()) sourceTitles[doc.id] = name.trim();
    }

    // Build the PPTX buffer
    const nodeBuffer = await buildPptxBuffer({
      deck: deckWithVisuals as SlideDeck,
      theme,
      mermaidPngDataUrls,
      slideImages,
      sourceTitles,
    });

    // Sanitize filename
    const safeTitle = deck.title.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").trim().slice(0, 180);
    const filename = `${safeTitle || "lecture-deck"}.pptx`;

    const isTooLarge = nodeBuffer.byteLength > MAX_DIRECT_EXPORT_BYTES;
    let storedPath: string | null = null;
    if (isExportArchiveEnabled() || (isTooLarge && isSupabaseConfigured())) {
      try {
        storedPath = await storeExport(projectId, nodeBuffer);
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "export_store_failed",
            errorName: error instanceof Error ? error.name : typeof error,
          }),
        );
      }
    }
    if (isTooLarge && !storedPath && process.env.VERCEL) {
      throw new ApiError(
        "This deck is too large to download directly. Replace some large pictures with smaller ones, then export again.",
        413,
      );
    }

    void logActivity({ uid, event: "export", outcome: "ok", projectId });

    const warningMessages = warnings
      .map((warning) => warning.message)
      .slice(0, 20);

    if (isTooLarge && storedPath) {
      return NextResponse.json(
        {
          downloadUrl: await exportDownloadUrl(storedPath, filename),
          filename,
          warnings: warningMessages,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    return new NextResponse(new Uint8Array(nodeBuffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "Content-Disposition": `attachment; filename="${asciiFilename(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Length": String(nodeBuffer.byteLength),
        "Cache-Control": "no-store",
        ...(warnings.length > 0
          ? { "X-Export-Warnings": encodeURIComponent(JSON.stringify(warningMessages)) }
          : {}),
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
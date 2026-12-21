import { logActivity } from "@/lib/admin/logs";
import { NextResponse, type NextRequest } from "next/server";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildPptxBuffer } from "@/lib/export/pptx";
import { isSupabaseConfigured, uploadObject } from "@/lib/storage/supabase";
import { defaultSlideImageDeps, loadSlideImages } from "@/lib/export/load-slide-images";
import { prepareStoredImage } from "@/lib/images/process";
import { setSlideImage } from "@/lib/projects/slide-image-service";
import { loadActiveDeck } from "@/lib/projects/deck-store";
import type { SlideDeck, Slide } from "@/lib/validation/slide-schema";
import { resolveSlideTheme } from "@/lib/design/slide-themes";
import type { SlideTheme } from "@/lib/validation/theme-schema";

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
  const slidesWithVisuals: Slide[] = [];

  for (const slide of deck.slides) {
    // Never re-add a visual the teacher explicitly removed; `visualAutoFilled`
    // survives the removal so the export safety net knows to leave it alone.
    if (slide.image || slide.storedImage || slide.mermaidCode || slide.visualAutoFilled) {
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

export const maxDuration = 60;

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

    // Load every image the shared resolver picked; failures become warnings.
    const { images: slideImages, warnings } = await loadSlideImages(
      projectId,
      deckWithVisuals as SlideDeck,
      new Set(Object.keys(mermaidPngDataUrls)),
      {
        ...defaultSlideImageDeps,
        // Keep a permanent copy of every hotlinked image that loaded, so later
        // exports read our own storage instead of depending on the host.
        persistRemote: async (slideId, bytes, sourceUrl) => {
          const image = await prepareStoredImage(bytes, { allowGif: true });
          const slide = deckWithVisuals.slides.find((candidate) => candidate.id === slideId);
          await setSlideImage({
            uid,
            projectRef,
            projectId,
            slideId,
            image,
            metadata: {
              source: "external",
              alt: slide?.image?.title ?? slide?.title,
              attribution: slide?.image?.attribution,
              license: slide?.image?.license,
              sourceUrl,
            },
          });
        },
      },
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

    // Convert Node.js Buffer to ArrayBuffer for NextResponse
    const arrayBuffer = nodeBuffer.buffer.slice(
      nodeBuffer.byteOffset,
      nodeBuffer.byteOffset + nodeBuffer.byteLength,
    ) as ArrayBuffer;

    // Sanitize filename
    const safeTitle = deck.title.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").trim().slice(0, 180);
    const filename = `${safeTitle || "lecture-deck"}.pptx`;

    // Optional archive copy in Supabase Storage (opt-in; the download itself
    // never depends on it).
    let archivedPath: string | null = null;
    if (process.env.SUPABASE_ARCHIVE_EXPORTS === "true" && isSupabaseConfigured()) {
      try {
        archivedPath = `exports/${projectId}/${Date.now()}.pptx`;
        await uploadObject(
          archivedPath,
          Buffer.from(nodeBuffer),
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        );
      } catch {
        archivedPath = null;
      }
    }

    void logActivity({ uid, event: "export", outcome: "ok", projectId });

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        ...(archivedPath ? { "X-Export-Storage-Path": archivedPath } : {}),
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(arrayBuffer.byteLength),
        "Cache-Control": "no-store",
        ...(warnings.length > 0
          ? { "X-Export-Warnings": encodeURIComponent(JSON.stringify(warnings.map((w) => w.message).slice(0, 20))) }
          : {}),
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
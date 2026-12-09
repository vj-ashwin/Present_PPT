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

    // Build the PPTX buffer
    const nodeBuffer = await buildPptxBuffer({
      deck: deck as SlideDeck,
      theme,
      mermaidPngDataUrls,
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

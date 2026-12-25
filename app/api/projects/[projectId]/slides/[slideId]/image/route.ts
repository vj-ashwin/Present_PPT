import { errorBody } from "@/lib/api/error-body";
import { NextResponse, type NextRequest } from "next/server";
import {
  ApiError,
  errorResponse,
  requireVerifiedToken,
} from "@/lib/firebase/api-auth";
import { getProjectRef } from "@/lib/outline/store";
import {
  ImageValidationError,
  prepareStoredImage,
} from "@/lib/images/process";
import { fetchRemoteImage } from "@/lib/images/remote-fetch";
import { RemoteImageError, UnsafeUrlError } from "@/lib/security/safe-fetch";
import {
  removeSlideImage,
  setSlideImage,
} from "@/lib/projects/slide-image-service";
import { storeRemoteSlideImage } from "@/lib/projects/store-remote-image";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { MAX_IMAGE_UPLOAD_BYTES } from "@/config/image-limits";

export const maxDuration = 30;

type RouteContext = {
  params: Promise<{ projectId: string; slideId: string }>;
};

const MAX_EXTERNAL_BYTES = 8 * 1024 * 1024;
// Multipart framing adds a little overhead on top of the file itself.
const MAX_REQUEST_BYTES = MAX_IMAGE_UPLOAD_BYTES + 64 * 1024;

function imageErrorResponse(error: unknown): NextResponse {
  if (error instanceof ImageValidationError) {
    return NextResponse.json(errorBody(415, error.message), { status: 415 });
  }
  if (error instanceof UnsafeUrlError) {
    return NextResponse.json(errorBody(400, error.message), { status: 400 });
  }
  if (error instanceof RemoteImageError) {
    return NextResponse.json(errorBody(502, error.message), { status: 502 });
  }
  return errorResponse(error);
}

function textField(form: FormData, name: string, max: number): string | undefined {
  const value = form.get(name);
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, max)
    : undefined;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "an external site";
  }
}

/**
 * Uploads a slide image (multipart `file`) or imports an external image
 * (JSON `{ action: "import-external", url }`). `{ action: "store-remote" }`
 * copies the image the slide already links to. Images are stored under
 * projects/{projectId}/slides/{slideId}/ and referenced by path only.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const token = await requireVerifiedToken(request, { checkRevoked: true });
    const { projectId, slideId } = await context.params;
    const projectRef = await getProjectRef(token.uid, projectId);
    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.toLowerCase().includes("application/json")) {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        throw new ApiError("The request body must be valid JSON.", 400);
      }
      const payload =
        body && typeof body === "object" ? (body as Record<string, unknown>) : {};
      if (payload.action === "store-remote") {
        enforceRateLimit("storeImage", token.uid);
        const result = await storeRemoteSlideImage({
          uid: token.uid,
          projectRef,
          projectId,
          slideId,
        });
        return NextResponse.json(result, { status: 201 });
      }
      if (payload.action !== "import-external") {
        throw new ApiError("Unknown image action.", 400);
      }
      const url = typeof payload.url === "string" ? payload.url.trim() : "";
      if (!url) throw new ApiError("An image URL is required.", 400);

      const bytes = await fetchRemoteImage(url, { maxBytes: MAX_EXTERNAL_BYTES });
      const image = await prepareStoredImage(bytes, { allowGif: true });
      const attribution =
        typeof payload.attribution === "string" && payload.attribution.trim()
          ? payload.attribution.trim()
          : `External image from ${hostOf(url)}`;

      const result = await setSlideImage({
        uid: token.uid,
        projectRef,
        projectId,
        slideId,
        image,
        metadata: {
          source: "external",
          alt: typeof payload.alt === "string" ? payload.alt : undefined,
          attribution,
          license: "External image (verify reuse rights)",
          sourceUrl: url,
        },
      });
      return NextResponse.json(result, { status: 201 });
    }

    const declared = Number(request.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
      throw new ApiError(
        "The image is too large. Images must be under 4 MB.",
        413,
      );
    }

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError("Choose an image file to upload.", 400);
    }
    if (file.size === 0) throw new ApiError("The image file is empty.", 400);
    if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
      throw new ApiError(
        "The image is too large. Images must be under 4 MB.",
        413,
      );
    }

    const sourceField = textField(form, "source", 20);
    const source = sourceField === "paste" ? "paste" : "upload";
    const image = await prepareStoredImage(Buffer.from(await file.arrayBuffer()));

    const result = await setSlideImage({
      uid: token.uid,
      projectRef,
      projectId,
      slideId,
      image,
      metadata: { source, alt: textField(form, "alt", 300) },
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return imageErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const token = await requireVerifiedToken(request, { checkRevoked: true });
    const { projectId, slideId } = await context.params;
    const projectRef = await getProjectRef(token.uid, projectId);
    const result = await removeSlideImage({ projectRef, projectId, slideId });
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

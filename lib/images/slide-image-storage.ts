import "server-only";

import { randomUUID } from "node:crypto";
import { getAdminStorage } from "@/lib/firebase/admin";
import type { SlideDeck, StoredImage } from "@/lib/validation/slide-schema";

const SIGNED_URL_TTL_MS = 6 * 60 * 60 * 1000;

function bucketName(): string {
  const name =
    process.env.FIREBASE_STORAGE_BUCKET ??
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
  if (!name) {
    throw new Error("The Firebase Storage bucket is not configured.");
  }
  return name;
}

function bucket() {
  return getAdminStorage().bucket(bucketName());
}

export function projectImagePrefix(projectId: string): string {
  return `projects/${projectId}/slides/`;
}

export function slideImagePrefix(projectId: string, slideId: string): string {
  return `${projectImagePrefix(projectId)}${safeSlideSegment(slideId)}/`;
}

/** A stored path is valid only inside its own project's slide folder. */
export function isProjectImagePath(
  projectId: string,
  storagePath: string,
): boolean {
  return (
    storagePath.startsWith(projectImagePrefix(projectId)) &&
    !storagePath.includes("..")
  );
}

export function buildImagePath(
  projectId: string,
  slideId: string,
  extension: string,
): string {
  return `${slideImagePrefix(projectId, slideId)}${randomUUID()}.${extension}`;
}

export function safeSlideSegment(slideId: string): string {
  return slideId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 100) || "slide";
}

export async function saveImage(
  storagePath: string,
  data: Buffer,
  contentType: string,
): Promise<void> {
  await bucket().file(storagePath).save(data, {
    contentType,
    resumable: false,
    metadata: { cacheControl: "private, max-age=0" },
  });
}

export async function readImage(storagePath: string): Promise<Buffer> {
  const [contents] = await bucket().file(storagePath).download();
  return contents;
}

export async function deleteImage(storagePath: string): Promise<void> {
  try {
    await bucket().file(storagePath).delete({ ignoreNotFound: true });
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code !== 404) throw error;
  }
}

export async function deleteImagePrefix(prefix: string): Promise<void> {
  await bucket().deleteFiles({ prefix, force: true });
}

export async function signedReadUrl(storagePath: string): Promise<string> {
  const [url] = await bucket()
    .file(storagePath)
    .getSignedUrl({
      version: "v4",
      action: "read",
      expires: Date.now() + SIGNED_URL_TTL_MS,
    });
  return url;
}

export async function withDisplayUrl(
  projectId: string,
  image: StoredImage,
): Promise<StoredImage> {
  if (!isProjectImagePath(projectId, image.storagePath)) {
    const { displayUrl: _discard, ...rest } = image;
    void _discard;
    return rest;
  }
  try {
    return { ...image, displayUrl: await signedReadUrl(image.storagePath) };
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "slide_image_sign_failed",
        errorName: error instanceof Error ? error.name : typeof error,
      }),
    );
    const { displayUrl: _discard, ...rest } = image;
    void _discard;
    return rest;
  }
}

/** Adds short-lived read URLs to a deck for API responses; never persisted. */
export async function attachDisplayUrls<T extends Pick<SlideDeck, "slides">>(
  projectId: string,
  deck: T,
): Promise<T> {
  if (!deck.slides.some((slide) => slide.storedImage)) return deck;
  const slides = await Promise.all(
    deck.slides.map(async (slide) =>
      slide.storedImage
        ? { ...slide, storedImage: await withDisplayUrl(projectId, slide.storedImage) }
        : slide,
    ),
  );
  return { ...deck, slides };
}

export function stripDisplayUrls<T extends Pick<SlideDeck, "slides">>(
  deck: T,
): T {
  return {
    ...deck,
    slides: deck.slides.map((slide) => {
      if (!slide.storedImage) return slide;
      const { displayUrl: _discard, ...stored } = slide.storedImage;
      void _discard;
      return { ...slide, storedImage: stored };
    }),
  };
}

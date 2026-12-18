import "server-only";

import { randomUUID } from "node:crypto";
import { ApiError } from "@/lib/firebase/api-auth";
import {
  createSignedUrls,
  downloadObject,
  removeObjects,
  removePrefix,
  uploadObject,
} from "@/lib/storage/supabase";
import type { SlideDeck, StoredImage } from "@/lib/validation/slide-schema";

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
  try {
    await uploadObject(storagePath, data, contentType);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "image_upload_failed",
        message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      }),
    );
    throw new ApiError(
      "The image could not be saved to storage. Check the Supabase settings and try again.",
      503,
    );
  }
}

export async function readImage(storagePath: string): Promise<Buffer> {
  return downloadObject(storagePath);
}

export async function deleteImage(storagePath: string): Promise<void> {
  await removeObjects([storagePath]);
}

export async function deleteImagePrefix(prefix: string): Promise<void> {
  await removePrefix(prefix);
}

export async function withDisplayUrl(
  projectId: string,
  image: StoredImage,
): Promise<StoredImage> {
  const { displayUrl: _discard, ...rest } = image;
  void _discard;
  if (!isProjectImagePath(projectId, image.storagePath)) return rest;
  try {
    const urls = await createSignedUrls([image.storagePath]);
    const displayUrl = urls.get(image.storagePath);
    return displayUrl ? { ...rest, displayUrl } : rest;
  } catch {
    return rest;
  }
}

/** Adds short-lived read URLs to a deck for API responses; never persisted. */
export async function attachDisplayUrls<T extends Pick<SlideDeck, "slides">>(
  projectId: string,
  deck: T,
): Promise<T> {
  if (!deck.slides.some((slide) => slide.storedImage)) return deck;
  const paths = deck.slides
    .map((slide) => slide.storedImage?.storagePath)
    .filter((path): path is string => Boolean(path))
    .filter((path) => isProjectImagePath(projectId, path));
  let urls = new Map<string, string>();
  try {
    urls = await createSignedUrls(paths);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "slide_image_sign_failed",
        errorName: error instanceof Error ? error.name : typeof error,
      }),
    );
  }
  const slides = deck.slides.map((slide) => {
    if (!slide.storedImage) return slide;
    const { displayUrl: _discard, ...rest } = slide.storedImage;
    void _discard;
    const displayUrl = urls.get(slide.storedImage.storagePath);
    return {
      ...slide,
      storedImage: displayUrl ? { ...rest, displayUrl } : rest,
    };
  });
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

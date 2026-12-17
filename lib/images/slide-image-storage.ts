import "server-only";

import { randomUUID } from "node:crypto";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApiError } from "@/lib/firebase/api-auth";
import { makeThumbnailDataUrl } from "@/lib/images/process";
import type { SlideDeck, StoredImage } from "@/lib/validation/slide-schema";

/**
 * Slide images live in the server-only Firestore collection `slideImages`
 * (no client rules grant access), so the app needs no Storage bucket and stays
 * on the Spark plan. `storagePath` is kept as the logical key.
 */
const COLLECTION = "slideImages";

function imageDocId(storagePath: string): string {
  return storagePath.replace(/\//g, "~");
}

function imageCollection() {
  return getAdminDb().collection(COLLECTION);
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
  try {
    const thumbnail = await makeThumbnailDataUrl(data);
    await imageCollection()
      .doc(imageDocId(storagePath))
      .set({
        path: storagePath,
        projectId: storagePath.split("/")[1] ?? "",
        data,
        contentType,
        thumbnail,
        bytes: data.byteLength,
        createdAt: new Date(),
      });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "image_save_failed",
        errorName: error instanceof Error ? error.name : typeof error,
      }),
    );
    throw new ApiError("The image could not be saved. Try again.", 503);
  }
}

export async function readImage(storagePath: string): Promise<Buffer> {
  const snapshot = await imageCollection().doc(imageDocId(storagePath)).get();
  const data = snapshot.data()?.data as Uint8Array | undefined;
  if (!snapshot.exists || !data) throw new Error("Stored image not found.");
  return Buffer.from(data);
}

export async function deleteImage(storagePath: string): Promise<void> {
  await imageCollection().doc(imageDocId(storagePath)).delete();
}

export async function deleteImagePrefix(prefix: string): Promise<void> {
  const snapshot = await imageCollection()
    .where("path", ">=", prefix)
    .where("path", "<", `${prefix}\uf8ff`)
    .select()
    .get();
  if (snapshot.empty) return;
  const db = getAdminDb();
  for (let index = 0; index < snapshot.docs.length; index += 400) {
    const batch = db.batch();
    for (const doc of snapshot.docs.slice(index, index + 400)) {
      batch.delete(doc.ref);
    }
    await batch.commit();
  }
}

async function readThumbnails(
  paths: string[],
): Promise<Map<string, string | undefined>> {
  const result = new Map<string, string | undefined>();
  if (paths.length === 0) return result;
  const refs = paths.map((path) => imageCollection().doc(imageDocId(path)));
  const snapshots = await getAdminDb().getAll(...refs);
  snapshots.forEach((snapshot, index) => {
    const thumbnail = snapshot.data()?.thumbnail;
    result.set(paths[index], typeof thumbnail === "string" ? thumbnail : undefined);
  });
  return result;
}

export async function withDisplayUrl(
  projectId: string,
  image: StoredImage,
): Promise<StoredImage> {
  const { displayUrl: _discard, ...rest } = image;
  void _discard;
  if (!isProjectImagePath(projectId, image.storagePath)) return rest;
  try {
    const thumbnails = await readThumbnails([image.storagePath]);
    const displayUrl = thumbnails.get(image.storagePath);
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
  let thumbnails = new Map<string, string | undefined>();
  try {
    thumbnails = await readThumbnails(paths);
  } catch {
    // Missing thumbnails show the "could not be loaded" state in the editor.
  }
  const slides = deck.slides.map((slide) => {
    if (!slide.storedImage) return slide;
    const { displayUrl: _discard, ...rest } = slide.storedImage;
    void _discard;
    const displayUrl = thumbnails.get(slide.storedImage.storagePath);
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

import "server-only";

import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApiError } from "@/lib/firebase/api-auth";
import {
  MAX_IMAGE_UPLOADS_PER_DAY,
  MAX_PROJECT_IMAGE_BYTES,
} from "@/config/image-limits";
import { updateActiveDeck } from "@/lib/projects/deck-store";
import type { StoredImageData } from "@/lib/images/process";
import {
  buildImagePath,
  deleteImage,
  isProjectImagePath,
  saveImage,
  safeSlideSegment,
  withDisplayUrl,
} from "@/lib/images/slide-image-storage";
import type { Slide, StoredImage } from "@/lib/validation/slide-schema";

export interface SlideImageMetadata {
  source: StoredImage["source"];
  alt?: string;
  attribution?: string;
  license?: string;
  sourceUrl?: string;
}

function today(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Counts an upload toward the per-user daily abuse cap, or throws. */
async function reserveUpload(uid: string): Promise<() => Promise<void>> {
  const ref = getAdminDb()
    .collection("users")
    .doc(uid)
    .collection("imageUploads")
    .doc(today());

  await getAdminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const count = Number(snapshot.data()?.count ?? 0) || 0;
    if (count >= MAX_IMAGE_UPLOADS_PER_DAY) {
      throw new ApiError(
        `Daily image upload limit reached (${MAX_IMAGE_UPLOADS_PER_DAY}). Try again tomorrow.`,
        429,
      );
    }
    transaction.set(ref, { count: count + 1, date: today() }, { merge: true });
  });

  return async () => {
    await ref.set({ count: FieldValue.increment(-1) }, { merge: true });
  };
}

export interface SlideImageResult {
  slide: Slide;
  revision: number;
}

/** Replaces one slide of the active deck inside the deck transaction. */
async function updateSlide(
  projectRef: DocumentReference,
  slideId: string,
  change: (slide: Record<string, unknown>) => Record<string, unknown>,
  options?: { keepRevision?: boolean },
): Promise<{ slide: Record<string, unknown>; revision: number }> {
  let updated: Record<string, unknown> = {};
  const { revision } = await updateActiveDeck(projectRef, ({ data }) => {
    const slides = [...(data.slides as Array<Record<string, unknown>>)];
    const index = slides.findIndex((slide) => slide.id === slideId);
    if (index < 0) throw new ApiError("Slide not found in the active deck.", 404);
    updated = change(slides[index]);
    slides[index] = updated;
    return { ...data, slides };
  }, options);
  return { slide: updated, revision };
}

export async function setSlideImage(input: {
  uid: string;
  projectRef: DocumentReference;
  projectId: string;
  slideId: string;
  image: StoredImageData;
  metadata: SlideImageMetadata;
  /**
   * Set when the app itself copies an image the slide already links to. The
   * copy is dropped if the teacher chose something else meanwhile, and it does
   * not use up the teacher's daily uploads.
   */
  replacesRemoteUrl?: string;
}): Promise<SlideImageResult> {
  const { uid, projectRef, projectId, slideId, image, metadata } = input;

  const [projectSnapshot, deckSnapshot] = await Promise.all([
    projectRef.get(),
    projectRef.collection("decks").doc("active").get(),
  ]);
  const currentSlides = deckSnapshot.data()?.slides;
  const current = Array.isArray(currentSlides)
    ? (currentSlides as Slide[]).find((slide) => slide.id === slideId)
    : undefined;
  if (!current) throw new ApiError("Slide not found in the active deck.", 404);

  const usedBytes = Number(projectSnapshot.data()?.imageStorageBytes ?? 0) || 0;
  const expectedDelta =
    image.buffer.byteLength - (current.storedImage?.bytes ?? 0);
  if (usedBytes + expectedDelta > MAX_PROJECT_IMAGE_BYTES) {
    throw new ApiError(
      `This project reached its image storage limit (${Math.round(
        MAX_PROJECT_IMAGE_BYTES / 1024 / 1024,
      )} MB). Remove an image first.`,
      413,
    );
  }

  const release = input.replacesRemoteUrl
    ? async () => undefined
    : await reserveUpload(uid);
  const storagePath = buildImagePath(
    projectId,
    safeSlideSegment(slideId),
    image.extension,
  );

  try {
    await saveImage(storagePath, image.buffer, image.contentType);

    const storedImage: StoredImage = {
      storagePath,
      contentType: image.contentType,
      width: image.width,
      height: image.height,
      bytes: image.buffer.byteLength,
      alt: (metadata.alt ?? "").slice(0, 300),
      source: metadata.source,
      ...(metadata.attribution
        ? { attribution: metadata.attribution.slice(0, 400) }
        : {}),
      ...(metadata.license ? { license: metadata.license.slice(0, 200) } : {}),
      ...(metadata.sourceUrl
        ? { sourceUrl: metadata.sourceUrl.slice(0, 2000) }
        : {}),
    };

    let previous: StoredImage | undefined;
    let result: Awaited<ReturnType<typeof updateSlide>>;
    try {
      result = await updateSlide(projectRef, slideId, (slide) => {
        const { image: remote, ...rest } = slide;
        previous = slide.storedImage as StoredImage | undefined;
        if (
          input.replacesRemoteUrl &&
          (previous ||
            (remote as Slide["image"])?.url !== input.replacesRemoteUrl)
        ) {
          throw new ApiError("The slide image was changed meanwhile.", 409);
        }
        // A chosen image replaces any earlier remote image; the diagram stays.
        return {
          ...rest,
          storedImage,
          visualPreference: "image",
          visual: { activeMode: "image" },
        };
      }, { keepRevision: Boolean(input.replacesRemoteUrl) });
    } catch (error) {
      await deleteImage(storagePath).catch(() => undefined);
      throw error;
    }

    await projectRef.update({
      imageStorageBytes: FieldValue.increment(
        image.buffer.byteLength - (previous?.bytes ?? 0),
      ),
    });
    if (previous && isProjectImagePath(projectId, previous.storagePath)) {
      await deleteImage(previous.storagePath).catch(() => undefined);
    }

    return {
      slide: {
        ...(result.slide as unknown as Slide),
        storedImage: await withDisplayUrl(projectId, storedImage),
      },
      revision: result.revision,
    };
  } catch (error) {
    await release().catch(() => undefined);
    throw error;
  }
}

export async function removeSlideImage(input: {
  projectRef: DocumentReference;
  projectId: string;
  slideId: string;
}): Promise<SlideImageResult> {
  const { projectRef, projectId, slideId } = input;
  let previous: StoredImage | undefined;
  const { slide, revision } = await updateSlide(projectRef, slideId, (current) => {
    const {
      storedImage,
      visualPreference: _pref,
      visual: _visual,
      ...rest
    } = current;
    void _pref;
    void _visual;
    previous = storedImage as StoredImage | undefined;
    return rest;
  });

  if (previous) {
    if (isProjectImagePath(projectId, previous.storagePath)) {
      await deleteImage(previous.storagePath);
    }
    await projectRef.update({
      imageStorageBytes: FieldValue.increment(-previous.bytes),
    });
  }

  return { slide: slide as unknown as Slide, revision };
}

import "server-only";

import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApiError } from "@/lib/firebase/api-auth";
import {
  MAX_IMAGE_UPLOADS_PER_DAY,
  MAX_PROJECT_IMAGE_BYTES,
} from "@/config/image-limits";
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

const ACTIVE_DECK_ID = "active";

export interface SlideImageMetadata {
  source: StoredImage["source"];
  alt?: string;
  attribution?: string;
  license?: string;
  sourceUrl?: string;
}

interface ActiveDeck {
  versionId: string;
  slides: Array<Record<string, unknown>>;
}

async function loadActiveDeck(projectRef: DocumentReference): Promise<ActiveDeck> {
  const snapshot = await projectRef.collection("decks").doc(ACTIVE_DECK_ID).get();
  const data = snapshot.data();
  if (!snapshot.exists || !data || !Array.isArray(data.slides)) {
    throw new ApiError("No active deck found. Generate one first.", 404);
  }
  const versionId =
    typeof data.versionId === "string" && data.versionId.trim()
      ? data.versionId
      : ACTIVE_DECK_ID;
  return { versionId, slides: data.slides as Array<Record<string, unknown>> };
}

async function writeSlides(
  projectRef: DocumentReference,
  deck: ActiveDeck,
  slides: Array<Record<string, unknown>>,
): Promise<void> {
  const db = getAdminDb();
  const batch = db.batch();
  const patch = { slides, updatedAt: FieldValue.serverTimestamp() };
  if (deck.versionId !== ACTIVE_DECK_ID) {
    batch.set(projectRef.collection("decks").doc(deck.versionId), patch, {
      merge: true,
    });
  }
  batch.set(projectRef.collection("decks").doc(ACTIVE_DECK_ID), patch, {
    merge: true,
  });
  await batch.commit();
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

function findSlide(deck: ActiveDeck, slideId: string): number {
  const index = deck.slides.findIndex((slide) => slide.id === slideId);
  if (index < 0) throw new ApiError("Slide not found in the active deck.", 404);
  return index;
}

export async function setSlideImage(input: {
  uid: string;
  projectRef: DocumentReference;
  projectId: string;
  slideId: string;
  image: StoredImageData;
  metadata: SlideImageMetadata;
}): Promise<Slide> {
  const { uid, projectRef, projectId, slideId, image, metadata } = input;
  const deck = await loadActiveDeck(projectRef);
  const index = findSlide(deck, slideId);
  const current = deck.slides[index];
  const previous = current.storedImage as StoredImage | undefined;

  const projectSnapshot = await projectRef.get();
  const usedBytes = Number(projectSnapshot.data()?.imageStorageBytes ?? 0) || 0;
  const delta = image.buffer.byteLength - (previous?.bytes ?? 0);
  if (usedBytes + delta > MAX_PROJECT_IMAGE_BYTES) {
    throw new ApiError(
      `This project reached its image storage limit (${Math.round(
        MAX_PROJECT_IMAGE_BYTES / 1024 / 1024,
      )} MB). Remove an image first.`,
      413,
    );
  }

  const release = await reserveUpload(uid);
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

    // A chosen image replaces any earlier remote image; the diagram stays.
    const { image: _remote, ...rest } = current;
    void _remote;
    const updated = {
      ...rest,
      storedImage,
      visualPreference: "image",
      visual: { activeMode: "image" },
    };
    const slides = [...deck.slides];
    slides[index] = updated;
    try {
      await writeSlides(projectRef, deck, slides);
    } catch (error) {
      await deleteImage(storagePath).catch(() => undefined);
      throw error;
    }

    await projectRef.update({
      imageStorageBytes: FieldValue.increment(delta),
    });
    if (previous && isProjectImagePath(projectId, previous.storagePath)) {
      await deleteImage(previous.storagePath).catch(() => undefined);
    }

    return {
      ...(updated as unknown as Slide),
      storedImage: await withDisplayUrl(projectId, storedImage),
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
}): Promise<Slide> {
  const { projectRef, projectId, slideId } = input;
  const deck = await loadActiveDeck(projectRef);
  const index = findSlide(deck, slideId);
  const current = deck.slides[index];
  const previous = current.storedImage as StoredImage | undefined;

  const {
    storedImage: _removed,
    visualPreference: _pref,
    visual: _visual,
    ...rest
  } = current;
  void _removed;
  void _pref;
  void _visual;
  const slides = [...deck.slides];
  slides[index] = rest;
  await writeSlides(projectRef, deck, slides);

  if (previous) {
    if (isProjectImagePath(projectId, previous.storagePath)) {
      await deleteImage(previous.storagePath);
    }
    await projectRef.update({
      imageStorageBytes: FieldValue.increment(-previous.bytes),
    });
  }

  return rest as unknown as Slide;
}

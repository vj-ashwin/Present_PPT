import "server-only";

import type { DocumentReference } from "firebase-admin/firestore";
import { loadRemoteImageBytes } from "@/lib/export/load-slide-images";
import { ApiError } from "@/lib/firebase/api-auth";
import { prepareStoredImage } from "@/lib/images/process";
import {
  setSlideImage,
  type SlideImageResult,
} from "@/lib/projects/slide-image-service";
import type { Slide } from "@/lib/validation/slide-schema";

/**
 * Copies the stock photo a slide links to into our own storage. Pixabay links
 * expire after about a day, so an expired one is looked up again first.
 */
export async function storeRemoteSlideImage(input: {
  uid: string;
  projectRef: DocumentReference;
  projectId: string;
  slideId: string;
}): Promise<SlideImageResult> {
  const { uid, projectRef, projectId, slideId } = input;
  const deck = await projectRef.collection("decks").doc("active").get();
  const slides = deck.data()?.slides;
  const slide = Array.isArray(slides)
    ? (slides as Slide[]).find((candidate) => candidate.id === slideId)
    : undefined;
  if (!slide) throw new ApiError("Slide not found in the active deck.", 404);
  if (!slide.image || slide.storedImage) {
    throw new ApiError("This slide has no linked image to store.", 409);
  }

  const { bytes } = await loadRemoteImageBytes(slide.image);
  return setSlideImage({
    uid,
    projectRef,
    projectId,
    slideId,
    image: await prepareStoredImage(bytes, { allowGif: true }),
    metadata: {
      source: "external",
      alt: slide.image.title,
      attribution: slide.image.attribution,
      license: slide.image.license,
      // The link the slide had, so a save from another tab can recognise it.
      sourceUrl: slide.image.url,
    },
    replacesRemoteUrl: slide.image.url,
  });
}

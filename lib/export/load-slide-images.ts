import "server-only";

import { mapLimit } from "@/lib/async/map-limit";
import {
  toPowerPointImage,
  type PowerPointImage,
} from "@/lib/images/process";
import { isProjectImagePath, readImage } from "@/lib/images/slide-image-storage";
import { fetchRemoteImage } from "@/lib/images/remote-fetch";
import { RemoteImageError } from "@/lib/security/safe-fetch";
import { resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";
import { isPixabayHotlink, refreshPixabayImage } from "@/lib/visuals/stock";
import type { SlideDeck, SlideImage } from "@/lib/validation/slide-schema";

export interface SlideImageWarning {
  slideId: string;
  slideNumber: number;
  message: string;
}

export interface SlideImageLoaderDeps {
  readStored: (storagePath: string) => Promise<Buffer>;
  fetchRemote: (url: string) => Promise<Buffer>;
  /**
   * Returns fresh URLs for a remote image whose stored links stopped working
   * (expiring provider hotlinks). Empty when the image cannot be re-resolved.
   */
  refreshRemote?: (image: SlideImage) => Promise<string[]>;
}

export const defaultSlideImageDeps: SlideImageLoaderDeps = {
  readStored: readImage,
  fetchRemote: (url) => fetchRemoteImage(url),
  refreshRemote: async (image) => {
    if (!isPixabayHotlink(image.url) && !isPixabayHotlink(image.thumbnailUrl)) {
      return [];
    }
    const fresh = await refreshPixabayImage(image);
    return fresh ? [fresh.url, fresh.thumbnailUrl] : [];
  },
};

const IMAGE_CONCURRENCY = 4;

/**
 * Downloads a linked image, trying the full size, the thumbnail, and then a
 * fresh link when the provider's link has expired.
 */
export async function loadRemoteImageBytes(
  image: Pick<SlideImage, "url" | "thumbnailUrl"> & Partial<SlideImage>,
  deps: Pick<
    SlideImageLoaderDeps,
    "fetchRemote" | "refreshRemote"
  > = defaultSlideImageDeps,
): Promise<{ bytes: Buffer; url: string }> {
  let lastReason = "";
  const tryUrls = async (urls: string[]) => {
    for (const url of urls) {
      try {
        const bytes = await deps.fetchRemote(url);
        await toPowerPointImage(bytes);
        return { bytes, url };
      } catch (error) {
        lastReason = error instanceof Error ? error.message : "unknown";
      }
    }
    return null;
  };

  const candidates = [...new Set([image.url, image.thumbnailUrl])].filter(Boolean);
  const loaded = await tryUrls(candidates);
  if (loaded) return loaded;

  if (deps.refreshRemote) {
    const fresh = await deps
      .refreshRemote(image as SlideImage)
      .catch(() => [] as string[]);
    const refreshed = await tryUrls(
      fresh.filter((url) => !candidates.includes(url)),
    );
    if (refreshed) return refreshed;
    if (fresh.length === 0 && isPixabayHotlink(image.url)) {
      lastReason =
        "The Pixabay link expired and the image could not be found again; pick a new image for this slide";
    }
  }
  throw new RemoteImageError(lastReason || "Remote image unavailable.");
}

/**
 * Loads the bytes of every slide image the resolver picked, converted for
 * PowerPoint. A failure never drops the image silently: it becomes a warning
 * that the export response and the exported slide both surface.
 */
export async function loadSlideImages(
  projectId: string,
  deck: SlideDeck,
  diagramSlideIds: ReadonlySet<string>,
  deps: SlideImageLoaderDeps = defaultSlideImageDeps,
): Promise<{
  images: Record<string, PowerPointImage>;
  warnings: SlideImageWarning[];
}> {
  const images: Record<string, PowerPointImage> = {};
  const warnings: SlideImageWarning[] = [];

  await mapLimit(deck.slides, IMAGE_CONCURRENCY, async (slide, index) => {
    const visual = resolveSlideVisual(slide, {
      diagramAvailable: diagramSlideIds.has(slide.id),
    });
    if (visual.kind !== "image") return;

    try {
      let bytes: Buffer;
      if (visual.source.type === "stored") {
        if (!isProjectImagePath(projectId, visual.source.storagePath)) {
          throw new Error("Stored image path is outside this project.");
        }
        bytes = await deps.readStored(visual.source.storagePath);
      } else {
        ({ bytes } = await loadRemoteImageBytes(
          { ...slide.image, url: visual.source.url, thumbnailUrl: visual.source.thumbnailUrl ?? visual.source.url },
          deps,
        ));
      }
      images[slide.id] = await toPowerPointImage(bytes);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      warnings.push({
        slideId: slide.id,
        slideNumber: index + 1,
        message: `Slide ${index + 1}: Image could not be loaded${
          reason ? ` (${reason.slice(0, 120)})` : ""
        }.`,
      });
    }
  });

  warnings.sort((left, right) => left.slideNumber - right.slideNumber);
  return { images, warnings };
}

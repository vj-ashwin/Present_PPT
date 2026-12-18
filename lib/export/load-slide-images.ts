import "server-only";

import {
  toPowerPointImage,
  type PowerPointImage,
} from "@/lib/images/process";
import { isProjectImagePath, readImage } from "@/lib/images/slide-image-storage";
import { fetchRemoteImage } from "@/lib/images/remote-fetch";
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
   * Called with the bytes of a remote image that loaded, so the caller can
   * store a permanent copy and stop depending on the host. Never throws into
   * the export.
   */
  persistRemote?: (slideId: string, bytes: Buffer, sourceUrl: string) => Promise<void>;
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

  for (const [index, slide] of deck.slides.entries()) {
    const visual = resolveSlideVisual(slide, {
      diagramAvailable: diagramSlideIds.has(slide.id),
    });
    if (visual.kind !== "image") continue;

    try {
      let bytes: Buffer | null = null;
      if (visual.source.type === "stored") {
        if (!isProjectImagePath(projectId, visual.source.storagePath)) {
          throw new Error("Stored image path is outside this project.");
        }
        bytes = await deps.readStored(visual.source.storagePath);
      } else {
        const candidates = [
          visual.source.url,
          visual.source.thumbnailUrl,
        ].filter((value, i, all): value is string =>
          Boolean(value) && all.indexOf(value) === i,
        );
        let lastReason = "";
        let usedUrl = candidates[0] ?? "";
        const tryCandidates = async (urls: string[]) => {
          for (const candidate of urls) {
            try {
              const fetched = await deps.fetchRemote(candidate);
              await toPowerPointImage(fetched);
              usedUrl = candidate;
              return fetched;
            } catch (error) {
              lastReason = error instanceof Error ? error.message : "unknown";
            }
          }
          return null;
        };
        bytes = await tryCandidates(candidates);
        if (!bytes && slide.image && deps.refreshRemote) {
          const fresh = await deps.refreshRemote(slide.image).catch(() => []);
          if (fresh.length > 0) {
            bytes = await tryCandidates(fresh.filter((url) => !candidates.includes(url)));
          } else if (isPixabayHotlink(slide.image.url)) {
            lastReason =
              "The Pixabay link expired and the image could not be found again; pick a new image for this slide";
          }
        }
        if (!bytes) throw new Error(lastReason || "Remote image unavailable.");
        await deps.persistRemote?.(slide.id, bytes, usedUrl).catch(() => undefined);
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
  }

  return { images, warnings };
}

import "server-only";

import {
  toPowerPointImage,
  type PowerPointImage,
} from "@/lib/images/process";
import { isProjectImagePath, readImage } from "@/lib/images/slide-image-storage";
import { safeFetchImage } from "@/lib/security/safe-fetch";
import { resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";
import type { SlideDeck } from "@/lib/validation/slide-schema";

export interface SlideImageWarning {
  slideId: string;
  slideNumber: number;
  message: string;
}

export interface SlideImageLoaderDeps {
  readStored: (storagePath: string) => Promise<Buffer>;
  fetchRemote: (url: string) => Promise<Buffer>;
}

const defaultDeps: SlideImageLoaderDeps = {
  readStored: readImage,
  fetchRemote: async (url) => {
    const host = new URL(url).hostname.toLowerCase();
    const result = await safeFetchImage(url, {
      headers: host.endsWith("pixabay.com")
        ? { Referer: "https://pixabay.com/" }
        : {},
    });
    return result.bytes;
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
  deps: SlideImageLoaderDeps = defaultDeps,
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
        for (const candidate of candidates) {
          try {
            bytes = await deps.fetchRemote(candidate);
            await toPowerPointImage(bytes);
            break;
          } catch {
            bytes = null;
          }
        }
        if (!bytes) throw new Error("Remote image unavailable.");
      }
      images[slide.id] = await toPowerPointImage(bytes);
    } catch {
      warnings.push({
        slideId: slide.id,
        slideNumber: index + 1,
        message: `Slide ${index + 1}: Image could not be loaded.`,
      });
    }
  }

  return { images, warnings };
}

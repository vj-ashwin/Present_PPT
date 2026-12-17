import "server-only";

import {
  toPowerPointImage,
  type PowerPointImage,
} from "@/lib/images/process";
import { isProjectImagePath, readImage } from "@/lib/images/slide-image-storage";
import { RemoteImageError, safeFetchImage } from "@/lib/security/safe-fetch";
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
  fetchRemote: fetchWithRetry,
};

const RETRY_DELAYS_MS = [1500, 3500];
const lastHostRequest = new Map<string, number>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Hosts such as Wikimedia answer 429 when several images come from them in a
 * burst, so requests to one host are spaced out and rate limits or timeouts
 * are retried with a short backoff before giving up.
 */
async function fetchWithRetry(url: string): Promise<Buffer> {
  const origin = new URL(url).origin;
  for (let attempt = 0; ; attempt += 1) {
    const wait = (lastHostRequest.get(origin) ?? 0) + 600 - Date.now();
    if (wait > 0) await sleep(wait);
    lastHostRequest.set(origin, Date.now());

    try {
      // Many image hosts refuse requests without a same-site Referer.
      const result = await safeFetchImage(url, {
        headers: { Referer: `${origin}/` },
        timeoutMs: 15_000,
      });
      return result.bytes;
    } catch (error) {
      const retryable = error instanceof RemoteImageError && error.retryable;
      if (!retryable || attempt >= RETRY_DELAYS_MS.length) throw error;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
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
        let lastReason = "";
        for (const candidate of candidates) {
          try {
            bytes = await deps.fetchRemote(candidate);
            await toPowerPointImage(bytes);
            break;
          } catch (error) {
            lastReason = error instanceof Error ? error.message : "unknown";
            bytes = null;
          }
        }
        if (!bytes) throw new Error(lastReason || "Remote image unavailable.");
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

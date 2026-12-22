import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { z } from "zod";
import { MIN_WORDS_FOR_ADS } from "../../config/ads";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// YAML turns an unquoted 2026-01-31 into a Date.
const isoDate = z.preprocess(
  (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value),
  z.iso.date(),
);

const pageFields = {
  title: z.string().min(1),
  description: z.string().min(1),
  date: isoDate,
  reviewed: z.boolean(),
};

const guideFrontmatterSchema = z.object(pageFields);

const galleryDeckSchema = z.object({
  ...pageFields,
  slides: z
    .array(
      z.object({
        title: z.string().min(1),
        bullets: z.array(z.string()).default([]),
        notes: z.string().optional(),
      }),
    )
    .min(1),
});

export type Guide = z.infer<typeof guideFrontmatterSchema> & {
  slug: string;
  body: string;
};

export type GalleryDeck = z.infer<typeof galleryDeckSchema> & { slug: string };

function contentDir(kind: "guides" | "gallery", root: string): string {
  return path.join(root, "content", kind);
}

/** Lets the operator read unreviewed drafts under 
pm run dev only. */
export function showDrafts(): boolean {
  return process.env.NODE_ENV === "development";
}

// Synchronous reads let Cache Components prerender these pages.
function readEntries<T extends { reviewed: boolean; date: string }>(
  dir: string,
  extension: string,
  parse: (source: string, slug: string) => T,
  includeDrafts: boolean,
): T[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(extension))
    .map((name) => ({ name, slug: name.slice(0, -extension.length) }))
    .filter(({ slug }) => SLUG_PATTERN.test(slug))
    .map(({ name, slug }) => parse(readFileSync(path.join(dir, name), "utf8"), slug))
    .filter((entry) => includeDrafts || entry.reviewed)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function listGuides(root: string = process.cwd(), includeDrafts = false): Guide[] {
  return readEntries(contentDir("guides", root), ".mdx", (source, slug) => {
    const { data, content } = matter(source);
    return { ...guideFrontmatterSchema.parse(data), slug, body: content };
  }, includeDrafts);
}

export function getGuide(slug: string, root?: string, includeDrafts = false): Guide | null {
  return listGuides(root, includeDrafts).find((guide) => guide.slug === slug) ?? null;
}

export function listGalleryDecks(
  root: string = process.cwd(),
  includeDrafts = false,
): GalleryDeck[] {
  return readEntries(contentDir("gallery", root), ".json", (source, slug) => ({
    ...galleryDeckSchema.parse(JSON.parse(source)),
    slug,
  }), includeDrafts);
}

export function getGalleryDeck(
  slug: string,
  root?: string,
  includeDrafts = false,
): GalleryDeck | null {
  return listGalleryDecks(root, includeDrafts).find((deck) => deck.slug === slug) ?? null;
}

export function countWords(markdown: string): number {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^(?:import|export)\s.*$/gm, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\]\([^)]*\)/g, "]");
  return text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

export function isLongEnoughForAds(markdown: string): boolean {
  return countWords(markdown) >= MIN_WORDS_FOR_ADS;
}

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import {
  countWords,
  getGalleryDeck,
  getGuide,
  isLongEnoughForAds,
  listGalleryDecks,
  listGuides,
} from "@/lib/public/content";
import { unpublishedRewrites } from "@/lib/public/routing";
import { NOINDEX_METADATA, publicMetadata } from "@/lib/public/metadata";

let root: string;

function guide(reviewed: boolean): string {
  return `---\ntitle: T\ndescription: D\ndate: 2026-01-31\nreviewed: ${reviewed}\n---\nBody`;
}

function deck(reviewed: boolean): string {
  return JSON.stringify({
    title: "T",
    description: "D",
    date: "2026-01-31",
    reviewed,
    slides: [{ title: "S" }],
  });
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "present-ppt-content-"));
  const guides = path.join(root, "content", "guides");
  const gallery = path.join(root, "content", "gallery");
  mkdirSync(guides, { recursive: true });
  mkdirSync(gallery, { recursive: true });
  writeFileSync(path.join(guides, "published.mdx"), guide(true));
  writeFileSync(path.join(guides, "draft.mdx"), guide(false));
  writeFileSync(path.join(gallery, "published.json"), deck(true));
  writeFileSync(path.join(gallery, "draft.json"), deck(false));
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("public content", () => {
  it("exposes only reviewed guides and decks", () => {
    expect(listGuides(root).map((entry) => entry.slug)).toEqual(["published"]);
    expect(getGuide("draft", root)).toBeNull();
    expect(listGalleryDecks(root).map((entry) => entry.slug)).toEqual(["published"]);
    expect(getGalleryDeck("draft", root)).toBeNull();
  });

  it("shows drafts only when asked", () => {
    expect(listGuides(root, true).map((entry) => entry.slug).sort()).toEqual(["draft", "published"]);
    expect(getGalleryDeck("draft", root, true)?.reviewed).toBe(false);
  });

  it("rewrites every unpublished slug so it returns 404", () => {
    const [guides] = unpublishedRewrites(root);
    const pattern = new RegExp(`^${guides.source.replace(/:slug\((.*)\)$/, "($1)")}$`);
    expect(pattern.test("/guides/published")).toBe(false);
    expect(pattern.test("/guides/draft")).toBe(true);
    expect(pattern.test("/guides/published-more")).toBe(true);
  });

  it("applies the 600-word threshold", () => {
    expect(countWords("## Two words\n[link](https://example.com/a/b)")).toBe(3);
    expect(isLongEnoughForAds("word ".repeat(599))).toBe(false);
    expect(isLongEnoughForAds("word ".repeat(600))).toBe(true);
  });
});

describe("crawling rules", () => {
  it("lists reviewed public pages only in the sitemap", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.com/");
    vi.spyOn(process, "cwd").mockReturnValue(root);
    expect(sitemap().map((entry) => entry.url)).toEqual(
      [
        "",
        "/about",
        "/contact",
        "/privacy-policy",
        "/terms",
        "/guides",
        "/guides/published",
        "/gallery",
        "/gallery/published",
      ].map((route) => `https://example.com${route}`),
    );
  });

  it("disallows app routes in robots", () => {
    expect(robots().rules).toEqual({
      userAgent: "*",
      allow: "/",
      disallow: ["/projects", "/settings", "/api", "/admin"],
    });
  });

  it("adds the AdSense meta tag to public metadata only", () => {
    vi.stubEnv("NEXT_PUBLIC_ADSENSE_ACCOUNT", "ca-pub-1");
    const metadata = publicMetadata({ title: "T", description: "D", path: "/about" });
    expect(metadata.other).toEqual({ "google-adsense-account": "ca-pub-1" });
    expect(NOINDEX_METADATA.other).toBeUndefined();
  });

  it("keeps ad scripts and public metadata off app routes", () => {
    const appRoutes = ["(auth)", "admin", "dashboard", "projects", "settings", "layout.tsx"];
    const files = appRoutes.flatMap((route) => {
      const target = path.join(process.cwd(), "app", route);
      if (route.endsWith(".tsx")) return [target];
      return readdirSync(target, { recursive: true, encoding: "utf8" })
        .filter((name) => name.endsWith(".tsx"))
        .map((name) => path.join(target, name));
    });
    for (const file of files) {
      expect(readFileSync(file, "utf8")).not.toMatch(/adsbygoogle|googlesyndication|publicMetadata/);
    }
  });
});

import { describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ getAdminDb: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: hoisted.getAdminDb }));

import { loadActiveDeck } from "@/lib/projects/deck-store";
import { resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";

describe("loadActiveDeck keeps visual fields", () => {
  it("preserves storedImage and the chosen mode so export shows the image", async () => {
    const stored = {
      storagePath: "projects/p/slides/s/a.jpg",
      contentType: "image/jpeg",
      width: 10,
      height: 10,
      bytes: 1,
      alt: "x",
      source: "external",
    };
    const data = {
      title: "Deck",
      slides: [
        {
          id: "s",
          order: 0,
          layout: "ConceptDiagram",
          title: "T",
          bullets: ["a"],
          mermaidCode: "flowchart TD\n A-->B",
          storedImage: stored,
          visual: { activeMode: "image" },
          visualPreference: "image",
          visualAutoFilled: true,
        },
      ],
    };
    const doc = { get: async () => ({ exists: true, data: () => data }) };
    const chain: Record<string, unknown> = {};
    chain.collection = () => chain;
    chain.doc = () => ({ ...chain, ...doc, collection: () => ({ doc: () => doc }) });
    hoisted.getAdminDb.mockReturnValue({
      collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({ collection: () => ({ doc: () => doc }) }) }) }) }),
    });

    const deck = await loadActiveDeck("u", "p");
    const slide = deck!.slides[0];
    expect(slide.storedImage?.storagePath).toBe(stored.storagePath);
    expect(slide.visual?.activeMode).toBe("image");
    expect(resolveSlideVisual(slide).kind).toBe("image");
  });
});

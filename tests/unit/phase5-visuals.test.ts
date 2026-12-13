import { describe, it, expect, vi } from "vitest";
import {
  validateMermaidSyntax,
  pickDiagramType,
  generateFallbackDiagram,
  generateMermaidDiagram,
  MERMAID_DIAGRAM_TYPES,
  type MermaidDiagramType,
} from "@/lib/visuals/mermaid";
import {
  WikimediaImageSchema,
  type SlideOutline,
  type LayoutType,
} from "@/lib/validation/outline-schema";
import {
  buildCommonsSearchQuery,
  buildImageSearchQuery,
  buildImageSearchSuggestions,
  dedupeImages,
  extractVisualKeywords,
  isBlockedImageFile,
  mapCommonsImage,
  mapWikipediaLeadImage,
  type WikimediaImage,
  type WikimediaSearchResult,
} from "@/lib/visuals/wikimedia";
import { mapPexelsPhoto, mapPixabayPhoto } from "@/lib/visuals/stock";
import { getDisplayImageUrl } from "@/lib/visuals/image-url";

const { generateTextMock } = vi.hoisted(() => ({
  generateTextMock: vi.fn(),
}));

vi.mock("@/lib/generation/provider", () => ({
  generateWithFallback: generateTextMock,
}));

const baseSlide: SlideOutline = {
  id: "slide-1",
  order: 0,
  title: "Test Slide",
  layoutType: "Definition",
  keyPoints: ["Point 1", "Point 2"],
  sourceCitations: [],
  estimatedMinutes: 3,
};

describe("Phase 5 - Visuals (Mermaid + Wikimedia)", () => {
  // --- Mermaid Diagram Tests ---

  describe("validateMermaidSyntax", () => {
    it("validates a simple flowchart", () => {
      const code = `flowchart TD
    A[Start] --> B[End]`;
      const result = validateMermaidSyntax(code);
      expect(result.valid).toBe(true);
    });

    it("validates a mindmap", () => {
      const code = `mindmap
  root((Central))
    Branch1
    Branch2`;
      const result = validateMermaidSyntax(code);
      expect(result.valid).toBe(true);
    });

    it("validates a timeline", () => {
      const code = `timeline
    title Test Timeline
    2020 : Event 1
    2021 : Event 2`;
      const result = validateMermaidSyntax(code);
      expect(result.valid).toBe(true);
    });

    it("validates a stateDiagram-v2", () => {
      const code = `stateDiagram-v2
    [*] --> State1
    State1 --> State2
    State2 --> [*]`;
      const result = validateMermaidSyntax(code);
      expect(result.valid).toBe(true);
    });

    it("validates a sequenceDiagram", () => {
      const code = `sequenceDiagram
    participant A
    participant B
    A->>B: Hello`;
      const result = validateMermaidSyntax(code);
      expect(result.valid).toBe(true);
    });

    it("rejects empty code", () => {
      const result = validateMermaidSyntax("");
      expect(result.valid).toBe(false);
      expect(result.error).toContain("Empty");
    });

    it("rejects code without valid diagram type", () => {
      const result = validateMermaidSyntax("not a diagram");
      expect(result.valid).toBe(false);
      expect(result.error).toContain("valid Mermaid diagram type");
    });

    it("rejects unbalanced brackets", () => {
      const code = `flowchart TD
    A[Start --> B[End]`;
      const result = validateMermaidSyntax(code);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("brackets");
    });

    it("rejects unbalanced parentheses", () => {
      const code = `flowchart TD
    A(Start --> B(End)`;
      const result = validateMermaidSyntax(code);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("parentheses");
    });

    it("rejects the reserved end node id", () => {
      const code = 'flowchart TD\n    start["Fresh Fish"] --> end["Shelf Life"]';
      const result = validateMermaidSyntax(code);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("reserved");
    });
  });

  describe("generateMermaidDiagram repair retry", () => {
    it("retries once with a repair prompt and returns the repaired code", async () => {
      generateTextMock
        .mockResolvedValueOnce({ text: "flowchart TD\n    A[Start --> B[End]" })
        .mockResolvedValueOnce({ text: "flowchart TD\n    A[Start] --> B[End]" });

      const result = await generateMermaidDiagram(baseSlide);

      expect(generateTextMock).toHaveBeenCalledTimes(2);
      expect(result.code).toContain("A[Start]");
      expect(validateMermaidSyntax(result.code).valid).toBe(true);

      const repairRequest = generateTextMock.mock.calls[1][0] as { prompt: string };
      expect(repairRequest.prompt).toContain("syntax error");
      expect(repairRequest.prompt).toContain("A[Start --> B[End]");
    });

    it("strips markdown fences from generated Mermaid code", async () => {
      generateTextMock.mockResolvedValueOnce({
        text: "```mermaid\nflowchart LR\n    A[Start] --> B[End]\n```",
      });

      const result = await generateMermaidDiagram(baseSlide);

      expect(result.code).toBe("flowchart LR\n    A[Start] --> B[End]");
      expect(validateMermaidSyntax(result.code).valid).toBe(true);
    });

    it("falls back to a guaranteed-valid diagram when repair also fails", async () => {
      generateTextMock
        .mockResolvedValueOnce({ text: "not mermaid at all" })
        .mockResolvedValueOnce({ text: "still not mermaid" });

      const result = await generateMermaidDiagram(baseSlide);

      expect(generateTextMock).toHaveBeenCalledTimes(2);
      expect(validateMermaidSyntax(result.code).valid).toBe(true);
      expect(result.code).toContain("flowchart LR");
      expect(result.code).toContain("Point 1");
    });
  });

  describe("pickDiagramType", () => {
    it("picks flowchart for Agenda layout", () => {
      const slide = { ...baseSlide, layoutType: "Agenda" as LayoutType };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("flowchart");
    });

    it("picks flowchart for WorkedExample layout", () => {
      const slide = { ...baseSlide, layoutType: "WorkedExample" as LayoutType };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("flowchart");
    });

    it("picks flowchart for TwoColumn layout", () => {
      const slide = { ...baseSlide, layoutType: "TwoColumn" as LayoutType };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("flowchart");
    });

    it("picks flowchart for process-related content", () => {
      const slide = { ...baseSlide, keyPoints: ["process flow", "step by step", "pipeline"] };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("flowchart");
    });

    it("picks flowchart for comparison content", () => {
      const slide = { ...baseSlide, layoutType: "ComparisonTable" as LayoutType };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("flowchart");
    });

    it("picks mindmap for ConceptDiagram layout", () => {
      const slide = { ...baseSlide, layoutType: "ConceptDiagram" as LayoutType };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("mindmap");
    });

    it("picks mindmap for hierarchy content", () => {
      const slide = { ...baseSlide, keyPoints: ["concept hierarchy", "structure relationship"] };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("mindmap");
    });

    it("picks timeline for chronological content", () => {
      const slide = { ...baseSlide, keyPoints: ["timeline of events", "history over time", "evolution"] };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("timeline");
    });

    it("picks stateDiagram-v2 for state-related content", () => {
      const slide = { ...baseSlide, keyPoints: ["state machine", "phase transition", "status changes"] };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("stateDiagram-v2");
    });

    it("picks sequenceDiagram for interaction content", () => {
      const slide = { ...baseSlide, keyPoints: ["sequence of steps", "protocol handshake", "interaction flow"] };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("sequenceDiagram");
    });

    it("defaults to flowchart for unrecognized content", () => {
      const slide = { ...baseSlide, keyPoints: ["generic content", "random points"] };
      expect(pickDiagramType(slide.layoutType, slide.title, slide.keyPoints)).toBe("flowchart");
    });
  });

  describe("generateFallbackDiagram", () => {
    const fallbackSlide: SlideOutline = {
      ...baseSlide,
      title: "Test Title",
      keyPoints: ["Point A", "Point B", "Point C"],
    };

    it("generates valid flowchart fallback", () => {
      const code = generateFallbackDiagram("flowchart", fallbackSlide);
      expect(code).toContain("flowchart LR");
      expect(code).toContain("Point A");
      expect(code).toContain("Point B");
    });

    it("generates valid mindmap fallback", () => {
      const code = generateFallbackDiagram("mindmap", fallbackSlide);
      expect(code).toContain("mindmap");
      expect(code).toContain("TestTitle");
    });

    it("generates valid timeline fallback", () => {
      const code = generateFallbackDiagram("timeline", fallbackSlide);
      expect(code).toContain("timeline");
      expect(code).toContain("title Test Title");
    });

    it("generates valid stateDiagram-v2 fallback", () => {
      const code = generateFallbackDiagram("stateDiagram-v2", fallbackSlide);
      expect(code).toContain("stateDiagram-v2");
      expect(code).toContain("[*]");
    });

    it("generates valid sequenceDiagram fallback", () => {
      const code = generateFallbackDiagram("sequenceDiagram", fallbackSlide);
      expect(code).toContain("sequenceDiagram");
      expect(code).toContain("participant");
    });
  });

  describe("MERMAID_DIAGRAM_TYPES", () => {
    it("includes all expected diagram types", () => {
      expect(MERMAID_DIAGRAM_TYPES).toContain("flowchart");
      expect(MERMAID_DIAGRAM_TYPES).toContain("sequenceDiagram");
      expect(MERMAID_DIAGRAM_TYPES).toContain("mindmap");
      expect(MERMAID_DIAGRAM_TYPES).toContain("stateDiagram-v2");
      expect(MERMAID_DIAGRAM_TYPES).toContain("timeline");
      expect(MERMAID_DIAGRAM_TYPES).toContain("classDiagram");
      expect(MERMAID_DIAGRAM_TYPES).toContain("erDiagram");
    });

    it("has correct count", () => {
      expect(MERMAID_DIAGRAM_TYPES.length).toBe(15);
    });
  });

  // --- Wikimedia Commons Tests ---

  describe("buildCommonsSearchQuery", () => {
    it("excludes scanned PDF and DjVu books", () => {
      const query = buildCommonsSearchQuery("fish anatomy");
      expect(query).toContain("fish anatomy");
      expect(query).toContain("-filetype:pdf");
      expect(query).toContain("-filetype:djvu");
    });
  });

  describe("isBlockedImageFile", () => {
    it("blocks PDF MIME types and extensions", () => {
      expect(
        isBlockedImageFile({ url: "https://example.org/book.pdf", mime: "application/pdf" }),
      ).toBe(true);
      expect(
        isBlockedImageFile({ url: "https://example.org/scan.djvu", mime: "image/vnd.djvu" }),
      ).toBe(true);
      expect(isBlockedImageFile({ title: "File:Textbook.pdf" })).toBe(true);
    });

    it("allows bitmap images", () => {
      expect(
        isBlockedImageFile({ url: "https://example.org/gills.jpg", mime: "image/jpeg" }),
      ).toBe(false);
      expect(
        isBlockedImageFile({ url: "https://example.org/diagram.svg", mime: "image/svg+xml" }),
      ).toBe(false);
    });
  });

  describe("dedupeImages", () => {
    const makeImage = (url: string): WikimediaImage => ({
      title: "File:Test.jpg",
      url,
      thumbnailUrl: `${url}?thumb`,
      license: "CC BY-SA 4.0",
      attribution: "Test",
    });

    it("keeps one result per URL", () => {
      const images = dedupeImages([
        makeImage("https://example.org/a.jpg"),
        makeImage("https://example.org/a.jpg"),
        makeImage("https://example.org/b.jpg"),
      ]);

      expect(images).toHaveLength(2);
      expect(images.map((image) => image.url)).toEqual([
        "https://example.org/a.jpg",
        "https://example.org/b.jpg",
      ]);
    });

    it("ignores empty URLs", () => {
      const empty = dedupeImages([makeImage("")]);
      expect(empty).toHaveLength(0);
    });
  });

  describe("mapCommonsImage", () => {
    const commonsPage = {
      pageid: 42,
      title: "File:Fish gills.jpg",
      imageinfo: [
        {
          url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Fish_gills.jpg",
          thumburl:
            "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Fish_gills.jpg/400px-Fish_gills.jpg",
          width: 1200,
          height: 800,
          mime: "image/jpeg",
          extmetadata: {
            LicenseShortName: { value: "CC BY-SA 4.0" },
            LicenseUrl: {
              value: "https://creativecommons.org/licenses/by-sa/4.0/",
            },
            Artist: { value: '<a href="/wiki/User:Jane">Jane Doe</a>' },
            Credit: { value: "Wikimedia Commons" },
            ImageDescription: { value: "<p>Gills of a fish</p>" },
          },
        },
      ],
    };

    it("maps license and strips HTML from attribution", () => {
      const image = mapCommonsImage(commonsPage);

      expect(image).not.toBeNull();
      expect(image?.url).toContain("Fish_gills.jpg");
      expect(image?.license).toBe("CC BY-SA 4.0");
      expect(image?.licenseUrl).toBe("https://creativecommons.org/licenses/by-sa/4.0/");
      expect(image?.attribution).toContain("Jane Doe");
      expect(image?.attribution).toContain("CC BY-SA 4.0");
      expect(image?.attribution).not.toContain("<a");
      expect(image?.description).toBe("Gills of a fish");
      expect(image?.source).toBe("wikimedia");
    });

    it("returns null for a PDF page", () => {
      const image = mapCommonsImage({
        pageid: 7,
        title: "File:Textbook.pdf",
        imageinfo: [
          {
            url: "https://upload.wikimedia.org/wikipedia/commons/7/7a/Textbook.pdf",
            width: 100,
            height: 100,
            mime: "application/pdf",
          },
        ],
      });

      expect(image).toBeNull();
    });
  });

  describe("mapWikipediaLeadImage", () => {
    const article = {
      pageid: 99,
      title: "Fish gill",
      thumbnail: {
        source: "https://upload.wikimedia.org/wikipedia/commons/thumb/gill.jpg/400px-gill.jpg",
        width: 400,
        height: 300,
      },
      original: {
        source: "https://upload.wikimedia.org/wikipedia/commons/gill.jpg",
        width: 1200,
        height: 900,
      },
    };

    it("maps article lead images with article attribution", () => {
      const image = mapWikipediaLeadImage(article);

      expect(image).not.toBeNull();
      expect(image?.source).toBe("wikipedia");
      expect(image?.url).toBe(article.original.source);
      expect(image?.width).toBe(1200);
      expect(image?.height).toBe(900);
      expect(image?.attribution).toContain("Fish gill");
      expect(image?.licenseUrl).toContain("en.wikipedia.org/wiki/Fish_gill");
    });

    it("keeps Commons licensing when the lead image resolves", () => {
      const resolved: WikimediaImage = {
        title: "File:Gill.jpg",
        url: "https://upload.wikimedia.org/wikipedia/commons/gill.jpg",
        thumbnailUrl: "https://upload.wikimedia.org/wikipedia/commons/thumb/gill.jpg",
        width: 1200,
        height: 900,
        license: "CC BY 2.0",
        licenseUrl: "https://creativecommons.org/licenses/by/2.0/",
        attribution: "Gill.jpg by Jane Doe (CC BY 2.0)",
        source: "wikimedia",
      };

      const image = mapWikipediaLeadImage(article, resolved);

      expect(image?.source).toBe("wikipedia");
      expect(image?.license).toBe("CC BY 2.0");
      expect(image?.attribution).toContain("Jane Doe");
    });
  });

  describe("extractVisualKeywords", () => {
    it("turns a sentence into 2-4 visual keywords", () => {
      const keywords = extractVisualKeywords("Muscle tissue is sterile.");
      expect(keywords).toBe("Muscle tissue sterile");
      expect(keywords.split(" ").length).toBeLessThanOrEqual(4);
    });

    it("removes stop words, punctuation, and duplicates", () => {
      const keywords = extractVisualKeywords(
        "The diagram of the cell membrane and the cell membrane!",
      );
      expect(keywords.toLowerCase()).not.toContain("the");
      expect(keywords.toLowerCase()).not.toContain("diagram");
      expect(keywords.toLowerCase()).toContain("cell");
      expect(keywords.toLowerCase()).toContain("membrane");
      expect(keywords.match(/membrane/gi)).toHaveLength(1);
    });

    it("caps output at four words", () => {
      const keywords = extractVisualKeywords(
        "alpha beta gamma delta epsilon zeta",
      );
      expect(keywords.split(" ")).toHaveLength(4);
    });
  });

  describe("buildImageSearchQuery", () => {
    it("uses concise title keywords instead of a full sentence", () => {
      const query = buildImageSearchQuery({
        title: "Muscle tissue is sterile.",
        keyPoints: ["nucleus", "mitochondria", "membrane"],
        layoutType: "ConceptDiagram",
      });

      expect(query).toBe("Muscle tissue sterile");
      expect(query).not.toContain("diagram illustration educational");
      expect(query.split(" ").length).toBeLessThanOrEqual(4);
    });

    it("includes visual hint keywords", () => {
      const query = buildImageSearchQuery({
        title: "Respiration",
        suggestedVisual: "fish gill anatomy",
        layoutType: "ConceptDiagram",
      });

      expect(query).toBe("fish gill anatomy");
      expect(query.split(" ").length).toBeLessThanOrEqual(4);
    });

    it("prefers the visual hint over the lecture title", () => {
      const query = buildImageSearchQuery({
        title: "Microbial Distribution in Fish",
        suggestedVisual: "A labeled diagram of fish gills with bacteria",
        layoutType: "ConceptDiagram",
      });

      expect(query.toLowerCase()).not.toContain("microbial");
      expect(query.toLowerCase()).not.toContain("diagram");
      expect(query).toContain("fish");
      expect(query).toContain("gills");
    });

    it("removes special characters", () => {
      const query = buildImageSearchQuery({
        title: "Cell!@# Structure$%",
        keyPoints: ["nucleus (membrane)", "mitochondria; ATP"],
        layoutType: "Definition",
      });

      expect(query).not.toMatch(/[!@#$%]/);
      expect(query).not.toMatch(/[();]/);
    });

    it("falls back to the project subject", () => {
      const query = buildImageSearchQuery({
        title: "",
        subject: "Fish Microbiology",
      });

      expect(query).toBe("Fish Microbiology");
    });
  });

  describe("buildImageSearchSuggestions", () => {
    const context = {
      title: "Microbial Distribution in Fish",
      keyPoints: [
        "Muscle tissue is sterile.",
        "External barriers harbor microbes.",
      ],
      suggestedVisual: "A labeled diagram of fish gills with bacteria",
      subject: "Fish Microbiology",
    };

    it("combines recent searches with slide and subject keywords", () => {
      const result = buildImageSearchSuggestions(context, [
        "fish gills",
        "Fish Gills",
        "spoilage bacteria",
      ]);

      expect(result.recent).toEqual(["fish gills", "spoilage bacteria"]);
      expect(result.suggested.length).toBeGreaterThan(0);
      expect(result.suggested.length).toBeLessThanOrEqual(6);
      expect(
        result.suggested.some((value) =>
          value.toLowerCase().includes("microbial"),
        ),
      ).toBe(true);
      expect(
        result.suggested.some((value) =>
          value.toLowerCase().includes("muscle"),
        ),
      ).toBe(true);
      expect(
        result.suggested.some((value) =>
          value.toLowerCase().includes("microbiology"),
        ),
      ).toBe(true);
      expect(result.suggested).not.toContain("diagram");
    });

    it("keeps every suggestion unique and 2-4 words long", () => {
      const result = buildImageSearchSuggestions(context, [
        "fish gills",
        "fish gills",
      ]);
      const all = [...result.recent, ...result.suggested].map((value) =>
        value.toLowerCase(),
      );

      expect(new Set(all).size).toBe(all.length);
      for (const value of result.suggested) {
        expect(value.split(" ").length).toBeGreaterThanOrEqual(2);
        expect(value.split(" ").length).toBeLessThanOrEqual(4);
      }
    });
  });

  describe("mapPexelsPhoto", () => {
    it("maps photographer credit and license", () => {
      const image = mapPexelsPhoto({
        id: 1,
        width: 1920,
        height: 1080,
        url: "https://www.pexels.com/photo/1/",
        photographer: "Ada Lovelace",
        src: {
          original: "https://images.pexels.com/photos/1/original.jpg",
          large2x: "https://images.pexels.com/photos/1/large2x.jpg",
          medium: "https://images.pexels.com/photos/1/medium.jpg",
        },
        alt: "Fish on ice",
      });

      expect(image.source).toBe("pexels");
      expect(image.url).toContain("large2x");
      expect(image.attribution).toContain("Ada Lovelace");
      expect(image.license).toBe("Pexels License");
      expect(image.licenseUrl).toContain("pexels.com/license");
    });
  });

  describe("mapPixabayPhoto", () => {
    it("maps user credit and license", () => {
      const image = mapPixabayPhoto({
        id: 2,
        pageURL: "https://pixabay.com/photos/2/",
        webformatURL: "https://cdn.pixabay.com/photo/2_640.jpg",
        largeImageURL: "https://cdn.pixabay.com/photo/2_1280.jpg",
        previewURL: "https://cdn.pixabay.com/photo/2_150.jpg",
        imageWidth: 1280,
        imageHeight: 720,
        user: "Grace Hopper",
        tags: "ocean, fish",
      });

      expect(image.source).toBe("pixabay");
      expect(image.url).toContain("1280");
      expect(image.thumbnailUrl).toContain("640");
      expect(image.title).toContain("ocean");
      expect(image.attribution).toContain("Grace Hopper");
      expect(image.license).toBe("Pixabay Content License");
    });
  });

  describe("getDisplayImageUrl", () => {
    it("proxies Pixabay and Pexels images", () => {
      const pixabay = getDisplayImageUrl(
        "https://pixabay.com/get/photo_640.jpg",
      );
      expect(pixabay).toContain("/api/image-proxy?url=");
      expect(decodeURIComponent(pixabay.split("url=")[1])).toBe(
        "https://pixabay.com/get/photo_640.jpg",
      );

      const pexels = getDisplayImageUrl(
        "https://images.pexels.com/photos/1/medium.jpg",
      );
      expect(pexels).toContain("/api/image-proxy?url=");
    });

    it("leaves Wikimedia and arbitrary external images untouched", () => {
      expect(
        getDisplayImageUrl(
          "https://upload.wikimedia.org/wikipedia/commons/a/ab/Fish.jpg",
        ),
      ).toBe("https://upload.wikimedia.org/wikipedia/commons/a/ab/Fish.jpg");
      expect(getDisplayImageUrl("https://example.org/diagram.jpg")).toBe(
        "https://example.org/diagram.jpg",
      );
    });

    it("keeps malformed URLs as-is", () => {
      expect(getDisplayImageUrl("not-a-url")).toBe("not-a-url");
    });
  });

  // --- Schema + Type Tests ---

  describe("WikimediaImageSchema", () => {
    it("accepts pasted external images without intrinsic dimensions", () => {
      const parsed = WikimediaImageSchema.safeParse({
        title: "diagram.jpg",
        url: "https://example.org/diagram.jpg",
        thumbnailUrl: "https://example.org/diagram.jpg",
        license: "External image (verify reuse rights)",
        attribution: "External image from example.org",
        source: "external",
      });

      expect(parsed.success).toBe(true);
    });

    it("rejects non-URL values", () => {
      const parsed = WikimediaImageSchema.safeParse({
        title: "diagram.jpg",
        url: "not-a-url",
        thumbnailUrl: "not-a-url",
        license: "External image",
        attribution: "Example",
      });

      expect(parsed.success).toBe(false);
    });
  });

  describe("Type definitions", () => {
    it("MermaidDiagram type has correct structure", () => {
      const diagram: MermaidDiagramType = "flowchart";
      expect(["flowchart", "mindmap", "timeline", "stateDiagram-v2", "sequenceDiagram"]).toContain(diagram);
    });

    it("WikimediaImage type has required fields", () => {
      const image: WikimediaImage = {
        title: "File:Test.jpg",
        url: "https://commons.wikimedia.org/wiki/File:Test.jpg",
        thumbnailUrl: "https://commons.wikimedia.org/wiki/File:Test.jpg?width=400",
        width: 800,
        height: 600,
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
        attribution: "Test by Author (CC BY-SA 4.0)",
      };
      expect(image.title).toBeTruthy();
      expect(image.url).toBeTruthy();
      expect(image.thumbnailUrl).toBeTruthy();
      expect(image.attribution).toBeTruthy();
    });

    it("WikimediaSearchResult type has correct structure", () => {
      const result: WikimediaSearchResult = {
        images: [],
        totalHits: 0,
        searchTerm: "test",
        offset: 0,
      };
      expect(result.images).toEqual([]);
      expect(result.totalHits).toBe(0);
      expect(result.searchTerm).toBe("test");
      expect(result.offset).toBe(0);
    });
  });
});

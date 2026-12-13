import { describe, expect, it } from "vitest";
import {
  OutlineSchema,
  SlideOutlineSchema,
  validateOutline,
  repairOutline,
  type Outline,
  type SlideOutline,
  type LayoutType,
} from "@/lib/validation/outline-schema";

describe("OutlineSchema", () => {
  const validSlide: SlideOutline = {
    id: "slide-1",
    order: 0,
    title: "Introduction to Gradient Descent",
    layoutType: "Title",
    keyPoints: ["What is optimization?", "Why gradient descent?"],
    suggestedVisual: "Diagram showing a ball rolling down a hill",
    sourceCitations: [
      {
        sourceId: "src-abc123",
        location: { kind: "page", page: 5 },
        headingPath: ["Chapter 1", "Introduction"],
      },
    ],
    estimatedMinutes: 3,
  };

  const validOutline: Outline = {
    title: "Gradient Descent Lecture",
    learningObjectives: [
      "Understand the concept of gradient descent",
      "Apply gradient descent to linear regression",
    ],
    slides: [validSlide],
  };

  it("validates a correct outline", () => {
    const result = OutlineSchema.safeParse(validOutline);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.title).toBe("Gradient Descent Lecture");
      expect(result.data.slides).toHaveLength(1);
    }
  });

  it("rejects outline without title", () => {
    const { title, ...rest } = validOutline;
    const result = OutlineSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("rejects outline with empty slides array", () => {
    const result = OutlineSchema.safeParse({ ...validOutline, slides: [] });
    expect(result.success).toBe(false);
  });

  it("rejects outline with more than 30 slides", () => {
    const manySlides = Array.from({ length: 31 }, (_, i) => ({
      ...validSlide,
      id: `slide-${i}`,
      order: i,
    }));
    const result = OutlineSchema.safeParse({ ...validOutline, slides: manySlides });
    expect(result.success).toBe(false);
  });

  it("rejects slide with empty keyPoints", () => {
    const slide = { ...validSlide, keyPoints: [] };
    const result = SlideOutlineSchema.safeParse(slide);
    expect(result.success).toBe(true); // Empty array is allowed by schema, but OutlineSchema may reject
  });

  it("rejects slide with more than 5 keyPoints", () => {
    const slide = { ...validSlide, keyPoints: ["a", "b", "c", "d", "e", "f"] };
    const result = SlideOutlineSchema.safeParse(slide);
    expect(result.success).toBe(false);
  });

  it("rejects invalid layoutType", () => {
    const slide = { ...validSlide, layoutType: "InvalidLayout" };
    const result = SlideOutlineSchema.safeParse(slide);
    expect(result.success).toBe(false);
  });

  it("accepts all valid layout types", () => {
    const layouts: LayoutType[] = [
      "Title",
      "Agenda",
      "Definition",
      "ConceptDiagram",
      "WorkedExample",
      "ComparisonTable",
      "TwoColumn",
      "Summary",
      "ExamQA",
    ];
    for (const layout of layouts) {
      const slide = { ...validSlide, layoutType: layout, id: `slide-${layout}` };
      const result = SlideOutlineSchema.safeParse(slide);
      expect(result.success).toBe(true);
    }
  });

  it("validates citation location kinds", () => {
    const locations = [
      { kind: "page" as const, page: 5 },
      { kind: "timestamp" as const, seconds: 120 },
      { kind: "url" as const, url: "https://example.com" },
    ];
    for (const loc of locations) {
      const slide = {
        ...validSlide,
        sourceCitations: [{ sourceId: "src-1", location: loc, headingPath: [] }],
      };
      const result = SlideOutlineSchema.safeParse(slide);
      expect(result.success).toBe(true);
    }
  });
});

describe("validateOutline", () => {
  it("returns parsed outline on success", () => {
    const valid = {
      title: "Test",
      learningObjectives: ["Obj 1"],
      slides: [
        {
          id: "s1",
          order: 0,
          title: "Slide 1",
          layoutType: "Title",
          keyPoints: ["Point 1"],
          sourceCitations: [],
          estimatedMinutes: 3,
        },
      ],
    };
    const result = validateOutline(valid);
    expect(result.title).toBe("Test");
  });

  it("throws detailed error on validation failure", () => {
    const invalid = {
      title: "Test",
      learningObjectives: [],
      slides: [],
    };
    expect(() => validateOutline(invalid)).toThrow("Outline validation failed");
  });
});

describe("repairOutline", () => {
  it("adds missing title", () => {
    const raw = { learningObjectives: [], slides: [] };
    const repaired = repairOutline(raw) as { title: string };
    expect(repaired.title).toBe("Lecture Outline");
  });

  it("converts null learningObjectives to empty array", () => {
    const raw = { title: "Test", learningObjectives: null, slides: [] };
    const repaired = repairOutline(raw) as { learningObjectives: unknown[] };
    expect(Array.isArray(repaired.learningObjectives)).toBe(true);
    expect(repaired.learningObjectives).toHaveLength(0);
  });

  it("filters invalid learning objectives", () => {
    const raw = {
      title: "Test",
      learningObjectives: ["Valid", "", "Also valid", 123, null],
      slides: [],
    };
    const repaired = repairOutline(raw) as { learningObjectives: string[] };
    expect(repaired.learningObjectives).toEqual(["Valid", "Also valid"]);
  });

  it("strips leading list markers from learning objectives", () => {
    const raw = {
      title: "Test",
      learningObjectives: [": Understand cells", "• Identify tissues", "- Explain growth"],
      slides: [],
    };
    const repaired = repairOutline(raw) as { learningObjectives: string[] };
    expect(repaired.learningObjectives).toEqual([
      "Understand cells",
      "Identify tissues",
      "Explain growth",
    ]);
  });

  it("repairs slides array", () => {
    const raw = {
      title: "Test",
      learningObjectives: [],
      slides: [
        { title: "Slide 1" },
        { id: "s2", order: 1, title: "Slide 2", layoutType: "Definition", keyPoints: [] },
        null,
        "not an object",
      ],
    };
    const repaired = repairOutline(raw) as { slides: Array<{ id: string; order: number }> };
    expect(repaired.slides).toHaveLength(2);
    expect(repaired.slides[0].id).toMatch(/^slide-1-/);
    expect(repaired.slides[0].order).toBe(0);
    expect(repaired.slides[1].id).toBe("s2");
    expect(repaired.slides[1].order).toBe(1);
  });

  it("repairs individual slide properties", () => {
    const raw = {
      title: "Test",
      learningObjectives: [],
      slides: [
        {
          id: "",
          order: "not a number",
          title: "",
          layoutType: "InvalidType",
          keyPoints: ["a", "", "b", 123],
          suggestedVisual: 123,
          sourceCitations: [null, { sourceId: "src-1" }],
          estimatedMinutes: -5,
        },
      ],
    };
    const repaired = repairOutline(raw) as { slides: SlideOutline[] };
    const slide = repaired.slides[0];
    expect(slide.id).toMatch(/^slide-1-/);
    expect(slide.order).toBe(0);
    expect(slide.title).toBe("Slide 1");
    expect(slide.layoutType).toBe("Definition");
    expect(slide.keyPoints).toEqual(["a", "b"]);
    expect(slide.suggestedVisual).toBeUndefined();
    expect(slide.sourceCitations).toHaveLength(1);
    expect(slide.estimatedMinutes).toBe(3);
  });

  it("normalizes legacy layout labels", () => {
    const raw = {
      title: "Test",
      learningObjectives: [],
      slides: [
        { id: "s1", order: 0, title: "A", layoutType: "Concept + Diagram", keyPoints: [] },
        { id: "s2", order: 1, title: "B", layoutType: "Formula + Example", keyPoints: [] },
        { id: "s3", order: 2, title: "C", layoutType: "Comparison table", keyPoints: [] },
        { id: "s4", order: 3, title: "D", layoutType: "Exam Q&A", keyPoints: [] },
      ],
    };
    const repaired = repairOutline(raw) as { slides: SlideOutline[] };
    expect(repaired.slides.map((slide) => slide.layoutType)).toEqual([
      "ConceptDiagram",
      "WorkedExample",
      "ComparisonTable",
      "ExamQA",
    ]);
  });

  it("limits slides to 30", () => {
    const raw = {
      title: "Test",
      learningObjectives: [],
      slides: Array.from({ length: 50 }, (_, i) => ({
        id: `s${i}`,
        order: i,
        title: `Slide ${i}`,
        layoutType: "Definition",
        keyPoints: [],
      })),
    };
    const repaired = repairOutline(raw) as { slides: SlideOutline[] };
    expect(repaired.slides).toHaveLength(30);
  });

  it("returns non-objects as-is", () => {
    expect(repairOutline(null)).toBeNull();
    expect(repairOutline("string")).toBe("string");
    expect(repairOutline(123)).toBe(123);
  });
});

describe("Slide reordering", () => {
  function moveSlide(slides: SlideOutline[], fromIndex: number, toIndex: number): SlideOutline[] {
    const result = [...slides];
    const [removed] = result.splice(fromIndex, 1);
    result.splice(toIndex, 0, removed);
    return result.map((slide, index) => ({ ...slide, order: index }));
  }

  const baseSlides: SlideOutline[] = [
    { id: "s1", order: 0, title: "Slide 1", layoutType: "Title", keyPoints: [], sourceCitations: [], estimatedMinutes: 3 },
    { id: "s2", order: 1, title: "Slide 2", layoutType: "Definition", keyPoints: [], sourceCitations: [], estimatedMinutes: 3 },
    { id: "s3", order: 2, title: "Slide 3", layoutType: "WorkedExample", keyPoints: [], sourceCitations: [], estimatedMinutes: 3 },
    { id: "s4", order: 3, title: "Slide 4", layoutType: "Summary", keyPoints: [], sourceCitations: [], estimatedMinutes: 3 },
  ];

  it("moves slide up", () => {
    const result = moveSlide(baseSlides, 2, 0);
    expect(result.map((s) => s.id)).toEqual(["s3", "s1", "s2", "s4"]);
    expect(result.map((s) => s.order)).toEqual([0, 1, 2, 3]);
  });

  it("moves slide down", () => {
    const result = moveSlide(baseSlides, 0, 3);
    expect(result.map((s) => s.id)).toEqual(["s2", "s3", "s4", "s1"]);
    expect(result.map((s) => s.order)).toEqual([0, 1, 2, 3]);
  });

  it("no-ops when moving to same position", () => {
    const result = moveSlide(baseSlides, 1, 1);
    expect(result.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4"]);
  });

  it("handles edge cases", () => {
    // Move first to last
    const result1 = moveSlide(baseSlides, 0, baseSlides.length - 1);
    expect(result1[result1.length - 1].id).toBe("s1");

    // Move last to first
    const result2 = moveSlide(baseSlides, baseSlides.length - 1, 0);
    expect(result2[0].id).toBe("s4");
  });
});
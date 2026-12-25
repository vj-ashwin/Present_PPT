import { describe, expect, it } from "vitest";
import {
  boxesForSlide,
  clampRect,
  columnItems,
  columnPatch,
  defaultBoxes,
  planDiagramMove,
  planTextBoxMove,
  updateBox,
} from "@/lib/slides/boxes";
import type { Slide } from "@/lib/validation/slide-schema";

function slide(overrides: Partial<Slide> = {}): Slide {
  return {
    id: "s1",
    order: 0,
    layout: "Definition",
    title: "Title",
    bullets: ["one", "two"],
    citations: [],
    estimatedMinutes: 3,
    ...overrides,
  } as unknown as Slide;
}

describe("slide boxes", () => {
  it("derives title and body boxes from the layout", () => {
    expect(defaultBoxes(slide()).map((b) => b.kind)).toEqual(["title", "body"]);
  });

  it("adds a visual box only when a diagram exists", () => {
    const withDiagram = slide({ mermaidCode: "graph TD; A-->B", layout: "ConceptDiagram" as Slide["layout"] });
    expect(boxesForSlide(withDiagram).some((b) => b.kind === "visual")).toBe(true);
    expect(boxesForSlide(slide()).some((b) => b.kind === "visual")).toBe(false);
  });

  it("keeps boxes inside the slide", () => {
    const r = clampRect({ x: 95, y: -4, w: 30, h: 500 });
    expect(r.x + r.w).toBeLessThanOrEqual(100);
    expect(r.y).toBe(0);
    expect(r.h).toBeLessThanOrEqual(100);
  });

  it("updates only the chosen box", () => {
    const boxes = defaultBoxes(slide());
    const next = updateBox(boxes, "body", { x: 10, y: 30, w: 40, h: 20 });
    expect(next.find((b) => b.id === "body")).toMatchObject({ x: 10, y: 30 });
    expect(next.find((b) => b.id === "title")).toEqual(boxes[0]);
  });

  it("moves body text to another slide as a text box", () => {
    const plan = planTextBoxMove(slide(), slide({ id: "s2", order: 1, bullets: [] }), "body")!;
    expect(plan.source.bullets).toEqual([]);
    const moved = plan.target.boxes!.find((b) => b.kind === "text")!;
    expect(moved.bullets).toEqual(["one", "two"]);
  });

  it("splits bullets over empty columns and keeps them when one is edited", () => {
    const two = slide({ layout: "TwoColumn", bullets: ["a", "b", "c"] });
    expect(columnItems(two)).toEqual({ left: ["a", "b"], right: ["c"] });
    const edited = { ...two, ...columnPatch(two, "left", ["a2", "b"]) };
    expect(columnItems(edited)).toEqual({ left: ["a2", "b"], right: ["c"] });
    expect(edited.bullets).toEqual([]);
  });

  it("does not bring a moved column back", () => {
    const two = slide({ layout: "TwoColumn", bullets: ["a", "b"] });
    const plan = planTextBoxMove(two, slide({ id: "s2", order: 1 }), "left")!;
    expect(columnItems({ ...two, ...plan.source })).toEqual({ left: [], right: ["b"] });
  });

  it("moves a diagram and clears it from the source", () => {
    const source = slide({ mermaidCode: "graph TD; A-->B", mermaidType: "flowchart" });
    const plan = planDiagramMove(source, slide({ id: "s2", order: 1 }))!;
    expect(plan.source.mermaidCode).toBeUndefined();
    expect(plan.target.mermaidCode).toBe("graph TD; A-->B");
    expect(plan.target.visual).toEqual({ activeMode: "mermaid" });
  });
});

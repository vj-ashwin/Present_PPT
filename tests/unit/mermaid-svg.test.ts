import { describe, expect, it } from "vitest";
import {
  mindmapToFlowchart,
  normalizeMermaidLabels,
  preferReadableFlowchart,
  prepareMermaidCode,
  repairReservedNodeIds,
} from "@/lib/visuals/mermaid-svg";

describe("Mermaid SVG helpers", () => {
  it("flips linear left-to-right flowcharts to top-down for the tall pane", () => {
    expect(preferReadableFlowchart("flowchart LR\n  A --> B")).toBe(
      "flowchart TD\n  A --> B",
    );
    expect(preferReadableFlowchart("graph RL\n  A --> B")).toBe(
      "graph TD\n  A --> B",
    );
  });

  it("keeps branching flows left-to-right so the branches stay side by side", () => {
    const code = "flowchart LR\n  A --> B\n  A --> C\n  B --> D";
    expect(preferReadableFlowchart(code)).toBe(code);
  });

  it("leaves top-down flows untouched", () => {
    const code = "flowchart TD\n  A --> B\n  B --> C\n  C --> D";
    expect(preferReadableFlowchart(code)).toBe(code);
  });

  it("converts a single-level mindmap into a clean hub-and-spoke flowchart", () => {
    const code = [
      "mindmap",
      "  root((Microbial Distribution in Fish))",
      '    point0["Muscle tissue is sterile."]',
      '    point1["Gills and skin harbor microbes."]',
    ].join("\n");

    const converted = mindmapToFlowchart(code);

    expect(converted).toContain("flowchart LR");
    expect(converted).toContain('mindRoot["Microbial Distribution in Fish"]');
    expect(converted).toContain(
      'mindRoot --- mind0["Muscle tissue is sterile."]',
    );
    expect(converted).toContain(
      'mindRoot --- mind1["Gills and skin harbor microbes."]',
    );
    expect(converted).not.toContain("mindmap");
    expect(converted).not.toContain("root((");
  });

  it("splits camelCase labels while converting a mindmap", () => {
    const code = [
      "mindmap",
      "  root((Spoilage))",
      "    barrierCollapse",
      "    offOdoursTMA",
    ].join("\n");

    const converted = mindmapToFlowchart(code);

    expect(converted).toContain('mindRoot --- mind0["barrier Collapse"]');
    expect(converted).toContain('mindRoot --- mind1["off Odours TMA"]');
  });

  it("leaves nested mindmaps unchanged", () => {
    const code = [
      "mindmap",
      "  root((Spoilage))",
      "    Enzymes",
      "      Proteolysis",
      "    Microbes",
    ].join("\n");

    expect(mindmapToFlowchart(code)).toBe(code);
  });

  it("prepares mindmaps and linear charts in one step", () => {
    expect(prepareMermaidCode("flowchart LR\n  A --> B")).toBe(
      "flowchart TD\n  A --> B",
    );

    const mindmap = [
      "mindmap",
      "  root((Hazards))",
      "    Biological",
      "    Chemical",
    ].join("\n");

    expect(prepareMermaidCode(mindmap)).toContain("flowchart LR");
    expect(prepareMermaidCode(mindmap)).toContain(
      'mindRoot --- mind1["Chemical"]',
    );
  });

  it("repairs stored diagrams that use the reserved end node id", () => {
    const code = [
      "flowchart TD",
      '  succ --> end["Quality Affected"]',
      "  end --> review",
    ].join("\n");

    const repaired = repairReservedNodeIds(code);

    expect(repaired).toContain('succ --> finish["Quality Affected"]');
    expect(repaired).toContain("finish --> review");
    expect(repaired).not.toMatch(/\bend\b/);
    expect(prepareMermaidCode(code)).not.toContain('end["');
  });

  it("keeps subgraph terminators and quoted labels containing end", () => {
    const code = [
      "flowchart TD",
      "  subgraph storage",
      '    A["The end of storage"] --> B',
      "  end",
      "  B --> end",
    ].join("\n");

    const repaired = repairReservedNodeIds(code);

    expect(repaired).toContain('A["The end of storage"]');
    expect(repaired).toMatch(/^\s*end\s*$/m);
    expect(repaired).toContain("B --> finish");
  });

  it("splits camelCase mindmap labels into words", () => {
    const code = [
      "mindmap",
      "  root((Post-Mortem Invasion))",
      "    barrierCollapse",
      "    offOdoursTMA",
      "    utilizesResources",
    ].join("\n");

    const normalized = normalizeMermaidLabels(code);

    expect(normalized).toContain("barrier Collapse");
    expect(normalized).toContain("off Odours TMA");
    expect(normalized).toContain("utilizes Resources");
    expect(normalized).toContain("root((Post-Mortem Invasion))");
  });

  it("adds spaces around slashes so labels do not break mid-word", () => {
    const code = 'flowchart LR\n  A["Preservation (Chilling/Freezing/MAP)"] --> B';
    const normalized = normalizeMermaidLabels(code);

    expect(normalized).toContain("Chilling / Freezing / MAP");
    expect(normalized).not.toContain("Freezing/MAP");
  });

  it("leaves URLs and unquoted syntax alone", () => {
    const code = 'flowchart LR\n  A["https://example.com/a/b"] --> B';
    expect(normalizeMermaidLabels(code)).toBe(code);
  });
});

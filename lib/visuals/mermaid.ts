import type { SlideOutline, LayoutType } from "@/lib/validation/outline-schema";
import type { MermaidDiagram as MermaidDiagramSchema } from "@/lib/validation/outline-schema";

export const MERMAID_DIAGRAM_TYPES = [
  "flowchart",
  "sequenceDiagram",
  "classDiagram",
  "stateDiagram-v2",
  "mindmap",
  "timeline",
  "pie",
  "quadrantChart",
  "erDiagram",
  "journey",
  "gitGraph",
  "C4Context",
  "C4Container",
  "C4Component",
  "C4Deployment",
] as const;

export type MermaidDiagramType = (typeof MERMAID_DIAGRAM_TYPES)[number];

export interface MermaidDiagram {
  type: MermaidDiagramType;
  code: string;
  caption?: string;
}

/**
 * Converts our MermaidDiagram to the schema type for storage
 */
export function toSchemaDiagram(d: MermaidDiagram): MermaidDiagramSchema {
  return {
    type: d.type,
    code: d.code,
    caption: d.caption,
  };
}

/**
 * Determines the best Mermaid diagram type for a given slide layout and content.
 */
export function pickDiagramType(layout: LayoutType, title: string, keyPoints: string[]): MermaidDiagramType {
  const text = `${title} ${keyPoints.join(" ")}`.toLowerCase();

  // First, check layout-specific types (layout only, no keywords)
  if (layout === "ComparisonTable") return "flowchart";
  if (layout === "ConceptDiagram") return "mindmap";
  if (layout === "ExamQA") return "flowchart";
  if (layout === "Summary") return "mindmap";
  if (layout === "Agenda") return "flowchart";
  if (layout === "WorkedExample") return "flowchart";
  if (layout === "TwoColumn") return "flowchart";

  // Then, check content-based keywords (for Definition and other layouts)
  if (/\b(timeline|history|evolution|chronology|over time)\b/.test(text)) {
    return "timeline";
  }
  if (/\b(state|phase|mode|status)\b/.test(text)) {
    return "stateDiagram-v2";
  }
  if (/\b(sequence|interaction|protocol|handshake)\b/.test(text)) {
    return "sequenceDiagram";
  }
  if (/\b(process|flow|step|stage|pipeline|workflow)\b/.test(text)) {
    return "flowchart";
  }
  if (/\b(compare|versus|vs|difference|contrast)\b/.test(text)) {
    return "flowchart";
  }
  if (/\b(concept|relationship|hierarchy|structure)\b/.test(text)) {
    return "mindmap";
  }
  if (/\b(derive|proof|equation|formula)\b/.test(text)) {
    return "flowchart";
  }
  if (/\b(question|answer|exam|quiz)\b/.test(text)) {
    return "flowchart";
  }
  if (/\b(summary|overview|key points)\b/.test(text)) {
    return "mindmap";
  }

  return "flowchart";
}

/**
 * Builds a prompt for generating Mermaid diagram code from slide content.
 */
function buildMermaidPrompt(
  diagramType: MermaidDiagramType,
  slide: { title: string; keyPoints: string[]; layoutType: LayoutType },
  context?: string,
): string {
  const typeGuidance: Record<string, string> = {
    flowchart: "Use flowchart TD for four or more sequential steps so labels stay large in the tall visual pane; use LR for two or three steps or a branching comparison. Max 6 nodes, short node labels (max 4 words and 24 characters each).",
    sequenceDiagram: "Use sequenceDiagram with participants and clear message arrows. Max 5 participants, 10 messages.",
    mindmap: "Use mindmap with a central node and 3-5 branches. Keep branch labels short.",
    "stateDiagram-v2": "Use stateDiagram-v2 with clear states and transitions. Max 6 states.",
    timeline: "Use timeline with year/month labels and concise events. Max 8 entries.",
    pie: "Use pie with 3-6 slices. Only if the data is naturally proportional.",
    quadrantChart: "Use quadrantChart for 2x2 comparisons. Provide x/y axis labels.",
    erDiagram: "Use erDiagram for entity relationships. Max 5 entities.",
    journey: "Use journey for user/task steps with scores. Max 6 steps.",
    gitGraph: "Use gitGraph for branching workflows. Keep it simple.",
    C4Context: "Use C4Context for system context. One system, 2-3 actors.",
    C4Container: "Use C4Container for container diagram. Max 5 containers.",
    C4Component: "Use C4Component for component diagram. Max 6 components.",
    C4Deployment: "Use C4Deployment for deployment nodes. Max 4 nodes.",
  };

  const guidance = typeGuidance[diagramType] ?? typeGuidance.flowchart;

  return `Generate a clean, valid Mermaid ${diagramType} diagram for this slide:

Slide Title: ${slide.title}
Layout: ${slide.layoutType}
Key Points:
${slide.keyPoints.map((k, i) => `${i + 1}. ${k}`).join("\n")}
${context ? `Context: ${context}` : ""}

${guidance}

CRITICAL RULES:
- Output ONLY the Mermaid code block, nothing else.
- No markdown fences, no explanations.
- Use only standard Mermaid syntax supported by mermaid@10+.
- Node IDs must be alphanumeric (no spaces, no special chars).
- Never use reserved node IDs such as end, graph, subgraph, class, click, style, or linkStyle. Use finish instead of end.
- Keep diagrams simple and readable; each node label must be at most 4 words and 24 characters.
- Prefer short noun phrases over sentences; put details in the slide bullets, not the diagram.
- Avoid: subgraphs, clickable links, custom CSS, advanced features that may not render.
- For flowchart: use TD for four or more sequential steps, LR for two or three steps or branching; max 6 nodes, simple node shapes (rectangles, diamonds).
- For mindmap: central topic, 3-5 short branch labels written as normal words with spaces, never camelCase.
- For timeline: format "YYYY-MM : Event description".
- For stateDiagram-v2: simple state names, clear transitions.`;
}

/**
 * Validates Mermaid syntax by attempting to parse it.
 * Returns { valid: true } or { valid: false, error: string }.
 */
export function validateMermaidSyntax(code: string): { valid: boolean; error?: string } {
  // Basic structural validation
  const trimmed = code.trim();

  if (!trimmed) {
    return { valid: false, error: "Empty diagram code" };
  }

  // Links and init directives have no place in a slide and are the only parts
  // of the syntax that can carry a script or change the renderer's settings.
  if (
    /(?:^|;)[ \t]*(?:click|callback|href)[ \t]+\S/m.test(trimmed) ||
    /javascript:/i.test(trimmed) ||
    trimmed.includes("%%{")
  ) {
    return {
      valid: false,
      error: "Links, click actions and init directives are not allowed",
    };
  }

  const firstLine = trimmed.split("\n")[0].trim().toLowerCase();

  // Must start with a known diagram type keyword
  const validStarters = [
    "flowchart",
    "graph",
    "sequencediagram",
    "classdiagram",
    "statediagram",
    "statediagram-v2",
    "mindmap",
    "timeline",
    "pie",
    "quadrantchart",
    "erdiagram",
    "journey",
    "gitgraph",
    "c4context",
    "c4container",
    "c4component",
    "c4deployment",
  ];

  const startsValid = validStarters.some((s) => firstLine.startsWith(s));
  if (!startsValid) {
    return {
      valid: false,
      error: `Diagram must start with a valid Mermaid diagram type (got: ${firstLine})`,
    };
  }

  // Check for balanced brackets in node definitions
  const openBrackets = (trimmed.match(/\[/g) ?? []).length;
  const closeBrackets = (trimmed.match(/\]/g) ?? []).length;
  if (openBrackets !== closeBrackets) {
    return { valid: false, error: "Unbalanced brackets in node labels" };
  }

  // Check for balanced parentheses
  const openParens = (trimmed.match(/\(/g) ?? []).length;
  const closeParens = (trimmed.match(/\)/g) ?? []).length;
  if (openParens !== closeParens) {
    return { valid: false, error: "Unbalanced parentheses" };
  }

  // `end` is reserved by Mermaid for subgraphs. A node with this ID parses as
  // valid text but throws at render time, leaving the slide without a visual.
  if (
    /^\s*(?:flowchart|graph)\b/i.test(trimmed) &&
    /\bend\s*(?:\[|\(|\{|\s*-->)/i.test(trimmed)
  ) {
    return {
      valid: false,
      error: 'Mermaid treats "end" as a reserved node ID; rename the node to "finish".',
    };
  }

  return { valid: true };
}

/**
 * Removes optional markdown fences so the raw Mermaid code reaches the
 * validator even when the model decorates its answer.
 */
export function stripMermaidFences(text: string): string {
  const fenced = text.match(/```(?:mermaid)?\s*([\s\S]*?)```/i);
  return (fenced?.[1] ?? text).trim();
}

/**
 * Generates a Mermaid diagram for a slide using the LLM, with one repair retry.
 */
export interface MermaidGenerationOptions {
  uid?: string;
  deadlineAt?: number;
  requestId?: string;
}

function toProviderCallOptions(
  options?: MermaidGenerationOptions,
): MermaidGenerationOptions | undefined {
  if (!options?.uid && !options?.deadlineAt && !options?.requestId) {
    return undefined;
  }
  return {
    ...(options.uid ? { uid: options.uid } : {}),
    ...(options.deadlineAt ? { deadlineAt: options.deadlineAt } : {}),
    ...(options.requestId ? { requestId: options.requestId } : {}),
  };
}

export async function generateMermaidDiagram(
  slide: SlideOutline,
  context?: string,
  options?: MermaidGenerationOptions,
): Promise<MermaidDiagram> {
  const diagramType = pickDiagramType(slide.layoutType, slide.title, slide.keyPoints);
  const prompt = buildMermaidPrompt(diagramType, slide, context);
  const providerOptions = toProviderCallOptions(options);

  // Dynamic import to avoid server-only issues in tests
  const { generateWithFallback } = await import("@/lib/generation/provider");

  const request = {
    systemInstruction:
      "You are a Mermaid diagram expert. Generate clean, valid Mermaid code only. No explanations, no markdown fences.",
    prompt,
    temperature: 0.1,
    maxOutputTokens: 2048,
  };
  const result = providerOptions
    ? await generateWithFallback(request, providerOptions)
    : await generateWithFallback(request);

  let code = stripMermaidFences(result.text);
  let validation = validateMermaidSyntax(code);

  if (!validation.valid) {
    // One repair attempt
    const repairPrompt = `The previous Mermaid code had a syntax error: ${validation.error}

Previous code:
\`\`\`
${code}
\`\`\`

Fix the syntax error and return ONLY the corrected Mermaid code.`;

    const repairRequest = {
      systemInstruction:
        "You are a Mermaid diagram expert. Fix the syntax error and return only valid Mermaid code.",
      prompt: repairPrompt,
      temperature: 0.1,
      maxOutputTokens: 2048,
    };
    const repairResult = providerOptions
      ? await generateWithFallback(repairRequest, providerOptions)
      : await generateWithFallback(repairRequest);

    code = stripMermaidFences(repairResult.text);
    validation = validateMermaidSyntax(code);
  }

  if (!validation.valid) {
    // Return a safe fallback diagram
    code = generateFallbackDiagram(diagramType, slide);
  }

  return { type: diagramType, code, caption: `${slide.title} diagram` };
}

/**
 * Generates a simple, guaranteed-valid fallback diagram.
 */
export function generateFallbackDiagram(
  diagramType: MermaidDiagramType,
  slide: SlideOutline,
): string {
  const safeTitle = slide.title.replace(/[^a-zA-Z0-9]/g, "");
  const safePoints = slide.keyPoints
    .slice(0, 4)
    .map((k, i) => `point${i}["${k.replace(/"/g, "")}"]`);

  switch (diagramType) {
    case "mindmap":
      return `mindmap
  root((${safeTitle}))
    ${safePoints.map((p) => `    ${p}`).join("\n    ")}`;

    case "timeline":
      return `timeline
    title ${slide.title}
    ${slide.keyPoints
      .slice(0, 5)
      .map((k, i) => `    ${2020 + i} : ${k.replace(/"/g, "")}`)
      .join("\n")}`;

    case "stateDiagram-v2":
      return `stateDiagram-v2
    [*] --> ${safePoints[0]?.replace(/\[.*/, "") ?? "Start"}
    ${safePoints
      .slice(0, -1)
      .map((p, i) => `    ${p.replace(/\[.*/, "")} --> ${safePoints[i + 1]?.replace(/\[.*/, "") ?? "End"}`)
      .join("\n")}
    ${safePoints[safePoints.length - 1]?.replace(/\[.*/, "") ?? "End"} --> [*]`;

    case "sequenceDiagram":
      return `sequenceDiagram
    participant ${safeTitle}
    ${safePoints
      .map((p) => `    ${safeTitle}->>${safeTitle}: ${p.replace(/.*\[(.*)\].*/, "$1")}`)
      .join("\n")}`;

    case "flowchart":
    default:
      return `flowchart LR
    ${safePoints.map((p) => `    ${p}`).join("\n    ")}
    ${safePoints
      .slice(0, -1)
      .map((_, i) => `    point${i} --> point${i + 1}`)
      .join("\n    ")}`;
  }
}

/**
 * Renders Mermaid code to SVG using the mermaid-cli (if available) or returns the code for client-side rendering.
 * For Phase 5, we return the code and let the client render it with mermaid.js.
 */
export function mermaidToSvg(code: string): Promise<string> {
  // Server-side rendering would require @mermaid-js/mermaid-cli and a headless browser.
  // For Phase 5, we return the code and render client-side with mermaid.js.
  // This is a placeholder for future server-side rendering.
  return Promise.resolve(code);
}
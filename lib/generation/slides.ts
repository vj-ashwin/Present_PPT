import "server-only";

import { SlideDeckSchema, repairSlideDeck, type SlideDeck, type Slide, type LayoutType, type Citation } from "@/lib/validation/slide-schema";
import { generateJson } from "@/lib/generation/provider";
import {
  getChunksBySourceIds,
  getProjectEmbeddingProviders,
  searchChunks,
  type RetrievedChunk,
} from "@/lib/retrieval/vector";
import { embedQueryForProviders } from "@/lib/retrieval/embedding";
import { reconcileCitations, selectPassagesForCitations } from "@/lib/retrieval/citations";
import type { TeacherIntake, GapAnswer, IntakeStyle, IntakeAudience, IntakeExamFocus, IntakeContext } from "@/lib/validation/intake-schema";

const MAX_RETRIEVED_PASSAGES = 12;

export interface SlideGenerationInput {
  uid: string;
  projectId: string;
  outline: {
    title: string;
    learningObjectives: string[];
    slides: Array<{
      id: string;
      order: number;
      title: string;
      layoutType: LayoutType;
      keyPoints: string[];
      suggestedVisual?: string;
      mermaidDiagram?: { type: string; code: string; caption?: string };
      image?: { url: string; title: string; attribution: string };
      sourceCitations: Citation[];
      estimatedMinutes: number;
    }>;
  };
  intake: TeacherIntake;
  gapAnswers: GapAnswer[];
}

export interface SlideGenerationResult {
  deck: SlideDeck;
  provider: string;
  model: string;
  passagesUsed: number;
}

export interface SingleSlideRegenerationInput {
  uid: string;
  projectId: string;
  deck: SlideDeck;
  slideId: string;
  instruction: string;
}

export interface SingleSlideRegenerationResult {
  slide: Slide;
  provider: string;
  model: string;
  passagesUsed: number;
}

function locationLabel(location: Citation["location"]): string {
  if (location.kind === "page") return `page ${location.page}`;
  if (location.kind === "timestamp") return `timestamp ${location.seconds}s`;
  return location.url;
}

function dedupePassages(chunks: RetrievedChunk[]): RetrievedChunk[] {
  const seen = new Set<string>();
  const result: RetrievedChunk[] = [];
  for (const chunk of chunks) {
    const key = chunk.chunkId;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(chunk);
  }
  return result;
}

function buildSlidePrompt(
  slide: Slide,
  instruction: string,
  passages: RetrievedChunk[],
  subject: string,
  intake: TeacherIntake,
  gapAnswers: GapAnswer[],
): string {
  const passagesBlock = passages
    .map((chunk, index) => {
      const heading = chunk.headingPath.length
        ? ` headingPath=${JSON.stringify(chunk.headingPath)}`
        : "";
      return `[${index + 1}] sourceId=${chunk.sourceId} location=${locationLabel(chunk.location)}${heading}\n${chunk.text.slice(0, 1500)}`;
    })
    .join("\n\n");

  const gapContext = gapAnswers
    .filter((g) => g.answer && g.answer.trim())
    .map((g) => `Q: ${g.questionId}\nA: ${g.answer}`)
    .join("\n\n");

  const layoutGuidance: Record<LayoutType, string> = {
    Title: "Title slide: title + subtitle only. No bullets.",
    Agenda: "Agenda slide: 4-7 short bullet items covering the lecture flow.",
    Definition: "Definition slide: concise term + definition in subtitle, 3-5 supporting bullets.",
    ConceptDiagram: "Concept + Diagram: title, 4-6 bullets explaining the concept, mermaidCode for diagram.",
    WorkedExample: "Worked Example: title, problem statement in subtitle, step-by-step bullets, equation if applicable.",
    ComparisonTable: "Comparison Table: title, table with headers and 3-8 rows comparing criteria.",
    TwoColumn: "Two-Column: title, leftColumn and rightColumn arrays (3-6 items each) for parallel content.",
    Summary: "Summary slide: 5-7 high-level recap bullets, no new content.",
    ExamQA: "Exam Q&A: 3-5 likely exam questions as bullets, answers in speakerNotes.",
  };

  const audience = intake.audience ?? { priorKnowledge: "not specified", weakAreas: "not specified" };
  const style = intake.style ?? { approach: "mixed", showDerivations: false, workedExamplesCount: 2 };
  const examFocus = intake.examFocus ?? { marksWeightage: "not specified" };

  return `You are an expert teaching assistant generating one slide for a university lecture deck.

Subject: ${subject}
Lecture context: ${intake.context.unitOrChapter ?? intake.context.subject} (${intake.context.durationMinutes} minutes, ${intake.context.classLevel})
Audience: ${audience.priorKnowledge}, weak areas: ${audience.weakAreas ?? "none specified"}
Style: ${style.approach} approach, ${style.showDerivations ? "show derivations" : "skip derivations"}, ${style.workedExamplesCount ?? 2} worked examples
Exam focus: ${examFocus.marksWeightage ?? "not specified"}

Teacher clarifications:
${gapContext || "None"}

Current slide specification:
${JSON.stringify(
  {
    id: slide.id,
    order: slide.order,
    layout: slide.layout,
    title: slide.title,
    subtitle: slide.subtitle,
    bullets: slide.bullets,
    leftColumn: slide.leftColumn,
    rightColumn: slide.rightColumn,
    table: slide.table,
    equation: slide.equation,
    mermaidCode: slide.mermaidCode,
    mermaidType: slide.mermaidType,
    image: slide.image
      ? { title: slide.image.title, attribution: slide.image.attribution }
      : null,
    speakerNotes: slide.speakerNotes,
    citations: slide.citations,
    estimatedMinutes: slide.estimatedMinutes,
  },
  null,
  2,
)}

Regeneration instruction: """${instruction}"""

Retrieved source passages (use ONLY these for content and citations):
${passagesBlock}

Layout-specific guidance: ${layoutGuidance[slide.layout]}

Rules:
- Keep slide face concise (~40 words max on slide, excluding speaker notes).
- bullets: max 7, each ≤ 8 words and ≤ 200 chars.
- leftColumn/rightColumn: max 7 items each, ≤ 300 chars.
- table: max 6 headers, max 12 rows, each cell ≤ 200 chars.
- speakerNotes: put explanations, derivations, and extended answers here (max 4000 chars).
- mermaidCode: valid Mermaid syntax for the given mermaidType. Keep diagrams clear and educational.
- citations: 1-8 citations. Use ONLY sourceId and location values from passages above. Never invent sources.
- estimatedMinutes: integer 1-30.
- Preserve the slide's id, order, layout, and any existing image/mermaid unless the instruction explicitly asks to change them.
- If the instruction says "keep visuals", do not modify image or mermaidCode.

Respond with a single JSON object matching this schema:
{
  "id": "string",
  "order": number,
  "layout": "one of: Title, Agenda, Definition, ConceptDiagram, WorkedExample, ComparisonTable, TwoColumn, Summary, ExamQA",
  "title": "string",
  "subtitle": "optional string",
  "bullets": ["string"],
  "leftColumn": ["string"] | null,
  "rightColumn": ["string"] | null,
  "table": {"headers": ["string"], "rows": [["string"]]} | null,
  "equation": "optional string",
  "mermaidCode": "optional string",
  "mermaidType": "optional enum",
  "image": {"url": "string", "proxyUrl": "optional string", "thumbnailUrl": "string", "title": "string", "attribution": "string", "license": "string"} | null,
  "speakerNotes": "optional string",
  "citations": [{"sourceId": "string", "location": {"kind": "page", "page": 1}, "headingPath": ["string"], "quoteSnippet": "optional string"}],
  "estimatedMinutes": 3
}`;
}

function buildDeckPrompt(
  outline: SlideGenerationInput["outline"],
  intake: TeacherIntake,
  gapAnswers: GapAnswer[],
  allPassages: RetrievedChunk[],
): string {
  const passagesBySource = new Map<string, RetrievedChunk[]>();
  for (const chunk of allPassages) {
    const arr = passagesBySource.get(chunk.sourceId) ?? [];
    arr.push(chunk);
    passagesBySource.set(chunk.sourceId, arr);
  }

  const gapContext = gapAnswers
    .filter((g) => g.answer && g.answer.trim())
    .map((g) => `Q: ${g.questionId}\nA: ${g.answer}`)
    .join("\n\n");

  const audience = intake.audience ?? { priorKnowledge: "not specified", weakAreas: "not specified" };
  const style = intake.style ?? { approach: "mixed", showDerivations: false, workedExamplesCount: 2 };
  const examFocus = intake.examFocus ?? { marksWeightage: "not specified" };

  return `You are an expert teaching assistant generating a complete lecture slide deck from an approved outline.

Subject: ${intake.context.subject}
Unit/Chapter: ${intake.context.unitOrChapter ?? "not specified"}
Duration: ${intake.context.durationMinutes} minutes (~${Math.round(intake.context.durationMinutes / 3)} slides)
Class level: ${intake.context.classLevel}
Audience: ${audience.priorKnowledge}, weak areas: ${audience.weakAreas ?? "none"}
Style: ${style.approach} approach, ${style.showDerivations ? "show derivations" : "skip derivations"}, ${style.workedExamplesCount ?? 2} worked examples
Exam focus: ${examFocus.marksWeightage ?? "not specified"}

Teacher clarifications:
${gapContext || "None"}

Approved outline:
${JSON.stringify(
  {
    title: outline.title,
    learningObjectives: outline.learningObjectives,
    slides: outline.slides.map((s) => ({
      id: s.id,
      order: s.order,
      title: s.title,
      layoutType: s.layoutType,
      keyPoints: s.keyPoints,
      suggestedVisual: s.suggestedVisual,
      mermaidDiagram: s.mermaidDiagram
        ? { type: s.mermaidDiagram.type, code: s.mermaidDiagram.code, caption: s.mermaidDiagram.caption }
        : null,
      image: s.image
        ? { title: s.image.title, attribution: s.image.attribution }
        : null,
      sourceCitations: s.sourceCitations,
      estimatedMinutes: s.estimatedMinutes,
    })),
  },
  null,
  2,
)}

Available source passages (grouped by sourceId for citation mapping):
${Array.from(passagesBySource.entries())
  .map(([sourceId, chunks]) =>
    chunks
      .map((c, i) => `[${sourceId}:${i}] ${locationLabel(c.location)}${c.headingPath.length ? ` headingPath=${JSON.stringify(c.headingPath)}` : ""}\n${c.text.slice(0, 1200)}`)
      .join("\n\n"),
  )
  .join("\n\n")}

Layout guidance:
- Title: title + subtitle only
- Agenda: 4-7 short bullets
- Definition: term in title, definition in subtitle, 3-5 bullets
- ConceptDiagram: concept bullets + mermaidCode diagram
- WorkedExample: problem in subtitle, step-by-step bullets, equation optional
- ComparisonTable: table with headers and 3-8 rows
- TwoColumn: leftColumn/rightColumn parallel content
- Summary: 5-7 recap bullets
- ExamQA: 3-5 likely questions as bullets, answers in speakerNotes

Rules for entire deck:
- ~40 words per slide face (bullets + table cells + columns).
- bullets: max 7, each ≤ 8 words / 200 chars.
- leftColumn/rightColumn: max 7 items, ≤ 300 chars.
- table: max 6 headers, max 12 rows, cells ≤ 200 chars.
- speakerNotes: explanations, derivations, extended answers (max 4000 chars).
- mermaidCode: valid Mermaid for mermaidType (flowchart, sequenceDiagram, mindmap, etc.).
- citations: 1-8 per slide, ONLY from provided passages. Use sourceId and exact location from passage headers.
- estimatedMinutes: 1-30 per slide.
- Preserve outline slide id, order, layout, and any existing image/mermaid from outline.

Respond with a single JSON object:
{
  "deckId": "string (generate a uuid-like id)",
  "outlineId": "string (from outline)",
  "title": "string (from outline)",
  "subtitle": "optional string",
  "slides": [ ... slide objects matching schema ... ]
}`;
}

const DECK_SYSTEM_PROMPT = `You are an expert teaching assistant generating complete lecture slide decks. Follow the approved outline exactly, ground every claim in the provided source passages, and return strict JSON only. No markdown, no commentary.`;

const SLIDE_SYSTEM_PROMPT = `You are an expert teaching assistant revising one slide of a professor's lecture deck. Follow the instruction exactly while keeping the slide concise and traceable to the supplied source passages. Return JSON only.`;

export async function generateSlideDeck(input: SlideGenerationInput): Promise<SlideGenerationResult> {
  const { uid, projectId, outline, intake, gapAnswers } = input;

  const allSourceIds = [
    ...new Set(outline.slides.flatMap((s) => s.sourceCitations.map((c) => c.sourceId))),
  ];

  const [chunks, providers] = await Promise.all([
    allSourceIds.length > 0 ? getChunksBySourceIds(uid, projectId, allSourceIds) : Promise.resolve([]),
    getProjectEmbeddingProviders(uid, projectId),
  ]);

  const query = `${outline.title} ${outline.learningObjectives.join(" ")} ${outline.slides.map((s) => s.title).join(" ")}`.slice(0, 600);
  const queryEmbeddings = await embedQueryForProviders(query, providers);

  const semanticMatches = await searchChunks({
    projectId,
    uid,
    queryEmbeddings,
    topK: MAX_RETRIEVED_PASSAGES,
    minScore: 0.15,
  });

  const citedPassages = outline.slides.flatMap((slide) =>
    selectPassagesForCitations(slide.sourceCitations, chunks, { maxPerCitation: 1, maxTotal: 8 }).map((m) => m.chunk as RetrievedChunk),
  );

  const allPassages = dedupePassages([...citedPassages, ...semanticMatches]).slice(0, MAX_RETRIEVED_PASSAGES);

  if (allPassages.length === 0) {
    throw new Error("No source passages available for slide generation. Add or re-process sources first.");
  }

  const result = await generateJson({
    systemInstruction: DECK_SYSTEM_PROMPT,
    prompt: buildDeckPrompt(outline, intake, gapAnswers, allPassages),
    temperature: 0.3,
    maxOutputTokens: 8192,
  });

  let deck = repairSlideDeck(result.data);
  if (!deck) {
    throw new Error("Generated deck did not match schema and could not be repaired.");
  }

  deck = {
    ...deck,
    outlineId: outline.slides[0]?.id ? `outline-${outline.slides[0].id}` : "outline-unknown",
    slides: deck.slides.map((slide, idx) => ({
      ...slide,
      order: idx,
      citations: reconcileCitations(slide.citations, allPassages, outline.slides[idx]?.sourceCitations ?? []),
    })),
  };

  return { deck, provider: result.provider, model: result.model, passagesUsed: allPassages.length };
}

export async function regenerateSlide(input: SingleSlideRegenerationInput): Promise<SingleSlideRegenerationResult> {
  const { uid, projectId, deck, slideId, instruction } = input;

  const slide = deck.slides.find((s) => s.id === slideId);
  if (!slide) throw new Error("Slide not found in deck.");

  const sourceIds = [...new Set(slide.citations.map((c) => c.sourceId))];

  const [chunks, providers] = await Promise.all([
    sourceIds.length > 0 ? getChunksBySourceIds(uid, projectId, sourceIds) : Promise.resolve([]),
    getProjectEmbeddingProviders(uid, projectId),
  ]);

  const query = [slide.title, ...slide.bullets, instruction].join(" ").slice(0, 600);
  const queryEmbeddings = await embedQueryForProviders(query, providers);

  const [semanticMatches, citationChunks] = await Promise.all([
    searchChunks({ projectId, uid, queryEmbeddings, topK: MAX_RETRIEVED_PASSAGES, minScore: 0.15 }),
    sourceIds.length > 0
      ? getChunksBySourceIds(uid, projectId, sourceIds)
      : Promise.resolve([]),
  ]);

  const citedPassages = selectPassagesForCitations(slide.citations, citationChunks, { maxPerCitation: 1, maxTotal: 8 }).map((m) => m.chunk as RetrievedChunk);

  const passages = dedupePassages([...citedPassages, ...semanticMatches]).slice(0, MAX_RETRIEVED_PASSAGES);

  if (passages.length === 0) {
    throw new Error("No source passages available for this slide. Add or re-process sources first.");
  }

  const result = await generateJson({
    systemInstruction: SLIDE_SYSTEM_PROMPT,
    prompt: buildSlidePrompt(slide, instruction, passages, deck.title, { context: { subject: deck.title } } as TeacherIntake, []),
    temperature: 0.3,
    maxOutputTokens: 4096,
  });

  let parsed = SlideDeckSchema.shape.slides.element.safeParse(result.data);
  if (!parsed.success) {
    const repaired = repairSlideDeck({ ...deck, slides: [result.data] });
    if (repaired && repaired.slides.length > 0) {
      parsed = SlideDeckSchema.shape.slides.element.safeParse(repaired.slides[0]);
    }
  }

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(issue ? `Regenerated slide invalid: ${issue.path.join(".")}: ${issue.message}` : "Regenerated slide did not match schema.");
  }

  const regenerated = parsed.data;
  const reconciledCitations = reconcileCitations(regenerated.citations, passages, slide.citations);

  return {
    slide: { ...regenerated, id: slide.id, order: slide.order, citations: reconciledCitations },
    provider: result.provider,
    model: result.model,
    passagesUsed: passages.length,
  };
}
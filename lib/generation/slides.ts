import "server-only";

import { randomUUID } from "node:crypto";
import {
  SlideDeckSchema,
  SlideImageSchema,
  repairSlide,
  repairSlideDeck,
  slideDeckIssues,
  type Citation,
  type LayoutType,
  type Slide,
  type SlideDeck,
  type SlideImage,
} from "@/lib/validation/slide-schema";
import { generateJson } from "@/lib/generation/provider";
import {
  getChunksBySourceIds,
  getProjectEmbeddingProviders,
  searchChunks,
  type RetrievedChunk,
} from "@/lib/retrieval/vector";
import { embedQueryForProviders } from "@/lib/retrieval/embedding";
import { reconcileCitations, selectPassagesForCitations } from "@/lib/retrieval/citations";
import type {
  TeacherIntake,
  GapAnswer,
} from "@/lib/validation/intake-schema";
import type { MermaidDiagram } from "@/lib/validation/outline-schema";
import type { SlideGenerationProgressUpdate } from "@/lib/projects/progress";

const MAX_RETRIEVED_PASSAGES = 12;
const MAX_BATCH_ATTEMPTS = 2;

/**
 * Four slides per provider call keeps each response well below output-token
 * limits. A 14-slide outline becomes four sequential batches instead of one
 * prompt that truncates and fails schema validation.
 */
export const SLIDE_BATCH_SIZE = 4;

export interface SlideGenerationInput {
  uid: string;
  projectId: string;
  outline: {
    id: string;
    title: string;
    learningObjectives: string[];
    slides: Array<{
      id: string;
      order: number;
      title: string;
      layoutType: LayoutType;
      keyPoints: string[];
      suggestedVisual?: string;
      mermaidDiagram?: {
        type: MermaidDiagram["type"];
        code: string;
        caption?: string;
      };
      image?: SlideImage;
      sourceCitations: Citation[];
      estimatedMinutes: number;
      notes?: string;
    }>;
  };
  intake: TeacherIntake;
  gapAnswers: GapAnswer[];
  onProgress?: (
    progress: SlideGenerationProgressUpdate,
  ) => Promise<void> | void;
}

export interface SlideGenerationResult {
  deck: SlideDeck;
  provider: string;
  model: string;
  passagesUsed: number;
  warnings: string[];
}

export interface SingleSlideRegenerationInput {
  uid: string;
  projectId: string;
  deck: SlideDeck;
  slideId: string;
  instruction: string;
  intake?: TeacherIntake;
}

export interface SingleSlideRegenerationResult {
  slide: Slide;
  provider: string;
  model: string;
  passagesUsed: number;
}

interface GeneratedBatch {
  slides: Slide[];
  provider: string;
  model: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

function passagesForBatch(
  batch: SlideGenerationInput["outline"]["slides"],
  allPassages: RetrievedChunk[],
): RetrievedChunk[] {
  const citations = batch.flatMap((slide) => slide.sourceCitations);
  const matched = selectPassagesForCitations(citations, allPassages, {
    maxPerCitation: 1,
    maxTotal: 8,
  }).map((passage) => passage.chunk as RetrievedChunk);

  return dedupePassages([...matched, ...allPassages]).slice(
    0,
    MAX_RETRIEVED_PASSAGES,
  );
}

function buildBatchPrompt(
  outline: SlideGenerationInput["outline"],
  batch: SlideGenerationInput["outline"]["slides"],
  batchIndex: number,
  totalBatches: number,
  intake: TeacherIntake,
  gapAnswers: GapAnswer[],
  passages: RetrievedChunk[],
): string {
  const passagesBlock = passages
    .map((chunk, index) => {
      const heading = chunk.headingPath.length
        ? ` headingPath=${JSON.stringify(chunk.headingPath)}`
        : "";
      return `[${index + 1}] sourceId=${chunk.sourceId} location=${locationLabel(chunk.location)}${heading}\n${chunk.text.slice(0, 1200)}`;
    })
    .join("\n\n");

  const gapContext = gapAnswers
    .filter((gap) => gap.answer && gap.answer.trim())
    .map((gap) => `Q: ${gap.questionId}\nA: ${gap.answer}`)
    .join("\n\n");

  const audience = intake.audience ?? {};
  const style = intake.style ?? {};
  const examFocus = intake.examFocus ?? {};

  const batchSpec = batch.map((slide) => ({
    id: slide.id,
    order: slide.order,
    layout: slide.layoutType,
    title: slide.title,
    keyPoints: slide.keyPoints,
    suggestedVisual: slide.suggestedVisual,
    mermaidCode: slide.mermaidDiagram?.code,
    mermaidType: slide.mermaidDiagram?.type,
    hasImage: Boolean(slide.image),
    sourceCitations: slide.sourceCitations,
    estimatedMinutes: slide.estimatedMinutes,
  }));

  const deckFlow = outline.slides
    .map((slide, index) => `${index + 1}. ${slide.title} [${slide.layoutType}]`)
    .join("\n");

  return `You are an expert teaching assistant writing slides ${batchIndex + 1} of ${totalBatches} for a university lecture deck.

Deck title: ${outline.title}
Subject: ${intake.context.subject}
Unit/Chapter: ${intake.context.unitOrChapter ?? "not specified"}
Duration: ${intake.context.durationMinutes} minutes
Class level: ${intake.context.classLevel ?? "not specified"}
Audience: ${audience.priorKnowledge ?? "not specified"}; weak areas: ${audience.weakAreas ?? "none specified"}
Style: ${style.approach ?? "mixed"} approach; ${style.showDerivations ? "show derivations" : "skip derivations"}; ${style.workedExamplesCount ?? 2} worked examples
Exam focus: ${examFocus.marksWeightage ?? "not specified"}

Learning objectives:
${outline.learningObjectives.length > 0 ? outline.learningObjectives.map((objective) => `- ${objective}`).join("\n") : "- Not specified"}

Teacher clarifications:
${gapContext || "None"}

Full deck flow (for continuity only; generate ONLY the batch below):
${deckFlow}

Batch ${batchIndex + 1} of ${totalBatches} — generate exactly ${batch.length} slide(s):
${JSON.stringify(batchSpec, null, 2)}

Source passages (use ONLY these for content and citations):
${passagesBlock}

Layout guidance:
- Title: title + subtitle only, no bullets.
- Agenda: 4-7 short bullets covering the lecture flow.
- Definition: term in title, definition in subtitle, 3-5 supporting bullets.
- ConceptDiagram: 3-5 concept bullets plus a compact Mermaid diagram that fits a 16:9 slide.
- WorkedExample: problem statement in subtitle, step-by-step bullets, equation optional.
- ComparisonTable: table with headers and 3-8 rows comparing criteria.
- TwoColumn: leftColumn and rightColumn arrays with parallel content.
- Summary: 5-7 recap bullets, no new content.
- ExamQA: 3-5 likely exam questions as bullets, answers in speakerNotes.

Rules:
- Return one JSON object with a "slides" array containing exactly ${batch.length} slide object(s), in the same order as the batch.
- Every slide must include: id, order, layout, title, bullets, citations, estimatedMinutes.
- Copy id, order, layout, and estimatedMinutes from the batch spec exactly.
- Build the slide face from the outline key points. Keep roughly 40 words on the slide face; move explanations and derivations into speakerNotes.
- bullets: max 7, each at most 200 characters.
- leftColumn/rightColumn: max 7 items, each at most 300 characters.
- table: max 6 headers and 12 rows, cells at most 200 characters.
- speakerNotes: max 4000 characters.
- If the batch spec has mermaidCode/mermaidType, copy them exactly into the slide.
- ConceptDiagram must include a valid mermaidCode. If the batch spec has none, create a short flowchart that teaches the concept.
- Mermaid fit: use only flowchart TD or flowchart LR, at most 8 nodes, node labels of at most 6 words, no subgraphs, no HTML, and no long sentences. The diagram is rendered beside the bullets on a 16:9 slide and must stay readable.
- ComparisonTable must include a table object with headers and rows, not bullets alone.
- Use exactly these field names: bullets, citations, speakerNotes, mermaidCode, mermaidType, table, leftColumn, rightColumn. Never use outline names such as keyPoints or sourceCitations.
- If a slide has hasImage=true, do not invent an image. The existing image is preserved automatically.
- citations: 1-8 per slide, using ONLY sourceId and location values from the passages above. Omit citations when no passage supports the claim.
- Return JSON only. No markdown, no commentary.`;
}

const BATCH_SYSTEM_PROMPT = `You are an expert teaching assistant writing a few slides of a university lecture deck at a time. Follow the approved outline, keep every claim traceable to the supplied passages, and return strict JSON only.`;

const SLIDE_SYSTEM_PROMPT = `You are an expert teaching assistant revising one slide of a professor's lecture deck. Follow the instruction exactly while keeping the slide concise and traceable to the supplied source passages. Return JSON only.`;

function extractSlideArray(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;

  const record = asRecord(data);
  if (!record) return [];

  if (Array.isArray(record.slides)) return record.slides;

  const deck = asRecord(record.deck);
  if (deck && Array.isArray(deck.slides)) return deck.slides;

  const slide = asRecord(record.slide);
  if (slide) return [slide];

  if ("title" in record || "layout" in record) return [record];

  return [];
}

function extractSingleSlide(data: unknown): unknown {
  if (Array.isArray(data)) return data[0];

  const record = asRecord(data);
  if (!record) return null;

  if (record.slide !== undefined) return record.slide;
  if (Array.isArray(record.slides)) return record.slides[0];

  const deck = asRecord(record.deck);
  if (deck && Array.isArray(deck.slides)) return deck.slides[0];

  return record;
}

async function generateBatch(
  outline: SlideGenerationInput["outline"],
  batch: SlideGenerationInput["outline"]["slides"],
  batchIndex: number,
  totalBatches: number,
  intake: TeacherIntake,
  gapAnswers: GapAnswer[],
  passages: RetrievedChunk[],
): Promise<GeneratedBatch> {
  let lastProblem = "";

  for (let attempt = 0; attempt < MAX_BATCH_ATTEMPTS; attempt += 1) {
    const retryNote =
      attempt > 0 && lastProblem
        ? `\n\nYour previous response was rejected: ${lastProblem}\nCorrect it and return exactly ${batch.length} slide(s).`
        : "";

    try {
      const result = await generateJson({
        systemInstruction: BATCH_SYSTEM_PROMPT,
        prompt:
          buildBatchPrompt(
            outline,
            batch,
            batchIndex,
            totalBatches,
            intake,
            gapAnswers,
            passages,
          ) + retryNote,
        temperature: 0.3,
        maxOutputTokens: 4096,
      });

      const rawSlides = extractSlideArray(result.data);
      if (rawSlides.length === 0) {
        lastProblem = "No slides array was found in the response.";
        continue;
      }

      const candidate = {
        deckId: "batch",
        outlineId: outline.id,
        title: outline.title,
        slides: rawSlides,
      };
      const repaired = repairSlideDeck(candidate);
      if (!repaired) {
        lastProblem =
          slideDeckIssues(candidate).join("; ") ||
          "The slide structure did not match the schema.";
        continue;
      }

      return {
        slides: repaired.slides,
        provider: result.provider,
        model: result.model,
      };
    } catch (error) {
      lastProblem = errorMessage(error);
    }
  }

  throw new Error(
    `Batch ${batchIndex + 1}/${totalBatches} failed after ${MAX_BATCH_ATTEMPTS} attempts: ${lastProblem || "unknown error"}`,
  );
}

function buildOutlineFallbackSlide(
  outlineSlide: SlideGenerationInput["outline"]["slides"][number],
  order: number,
): Slide {
  const image = outlineSlide.image
    ? SlideImageSchema.safeParse(outlineSlide.image)
    : null;

  return {
    id: outlineSlide.id,
    order,
    layout: outlineSlide.layoutType,
    title: outlineSlide.title,
    bullets: outlineSlide.keyPoints
      .slice(0, 7)
      .map((point) => point.slice(0, 200)),
    ...(outlineSlide.mermaidDiagram
      ? {
          mermaidCode: outlineSlide.mermaidDiagram.code.slice(0, 4000),
          mermaidType: outlineSlide.mermaidDiagram.type,
        }
      : {}),
    ...(image?.success ? { image: image.data } : {}),
    ...(outlineSlide.notes
      ? { speakerNotes: outlineSlide.notes.slice(0, 4000) }
      : {}),
    ...(outlineSlide.suggestedVisual
      ? { suggestedVisual: outlineSlide.suggestedVisual.slice(0, 500) }
      : {}),
    citations: outlineSlide.sourceCitations,
    estimatedMinutes: outlineSlide.estimatedMinutes,
  };
}

function mergeBatchSlide(
  generated: Slide | null,
  outlineSlide: SlideGenerationInput["outline"]["slides"][number],
  order: number,
  passages: RetrievedChunk[],
): Slide {
  const slide = generated ?? buildOutlineFallbackSlide(outlineSlide, order);
  const outlineImage = outlineSlide.image
    ? SlideImageSchema.safeParse(outlineSlide.image)
    : null;
  const image = slide.image ?? (outlineImage?.success ? outlineImage.data : undefined);
  const citations = reconcileCitations(
    slide.citations,
    passages,
    outlineSlide.sourceCitations,
  );

  return {
    id: outlineSlide.id,
    order,
    layout: outlineSlide.layoutType,
    title: slide.title.trim() || outlineSlide.title,
    ...(slide.subtitle ? { subtitle: slide.subtitle } : {}),
    bullets: slide.bullets,
    ...(slide.leftColumn ? { leftColumn: slide.leftColumn } : {}),
    ...(slide.rightColumn ? { rightColumn: slide.rightColumn } : {}),
    ...(slide.table ? { table: slide.table } : {}),
    ...(slide.equation ? { equation: slide.equation } : {}),
    ...(slide.mermaidCode
      ? { mermaidCode: slide.mermaidCode }
      : outlineSlide.mermaidDiagram
        ? { mermaidCode: outlineSlide.mermaidDiagram.code.slice(0, 4000) }
        : {}),
    ...(slide.mermaidType
      ? { mermaidType: slide.mermaidType }
      : outlineSlide.mermaidDiagram
        ? { mermaidType: outlineSlide.mermaidDiagram.type }
        : {}),
    ...(image ? { image } : {}),
    ...(slide.speakerNotes
      ? { speakerNotes: slide.speakerNotes }
      : outlineSlide.notes
        ? { speakerNotes: outlineSlide.notes.slice(0, 4000) }
        : {}),
    ...(slide.suggestedVisual
      ? { suggestedVisual: slide.suggestedVisual }
      : outlineSlide.suggestedVisual
        ? { suggestedVisual: outlineSlide.suggestedVisual.slice(0, 500) }
        : {}),
    citations,
    estimatedMinutes: outlineSlide.estimatedMinutes,
  };
}

/**
 * Auto-fills missing visuals for slides that lack images or Mermaid diagrams.
 * Searches for relevant images on Wikimedia/Wikipedia, or generates a Mermaid
 * diagram for process/sequence/hierarchy content.
 */
async function autoFillSlideVisuals(
  slide: Slide,
  uid: string,
  projectId: string,
): Promise<Slide> {
  // Skip if slide already has an image or Mermaid diagram
  if (slide.image || slide.mermaidCode) return slide;

  // Skip Title and ComparisonTable layouts (they don't need visuals in the same way)
  if (slide.layout === "Title" || slide.layout === "ComparisonTable") {
    return slide;
  }

  try {
    // Import dynamically to avoid circular dependencies
    const { searchImages } = await import("@/lib/visuals/wikimedia");
    const { generateMermaidDiagram } = await import("@/lib/visuals/mermaid");

    // Build search keywords from slide title + suggestedVisual
    const keywords = [
      slide.title,
      slide.suggestedVisual ?? "",
      ...slide.bullets.slice(0, 2),
    ]
      .filter(Boolean)
      .join(" ");

    if (!keywords.trim()) return slide;

    // 1. Try to find a relevant image
    const searchResult = await searchImages(keywords, 3, 0);
    if (searchResult.images.length > 0) {
      const image = searchResult.images[0];
      return {
        ...slide,
        image,
        suggestedVisual: undefined, // Clear suggested visual since we have an image
      };
    }

    // 2. If no image found, try to generate a Mermaid diagram for process/sequence/hierarchy content
    const layoutTypesWithDiagrams = ["Definition", "Summary", "ExamQA", "WorkedExample", "ConceptDiagram"];
    const text = `${slide.title} ${slide.bullets.join(" ")} ${slide.suggestedVisual ?? ""}`.toLowerCase();

    const isProcessContent = /process|flow|step|stage|pipeline|workflow|sequence|interaction|protocol|handshake/.test(text);
    const isHierarchyContent = /\b(concept|relationship|hierarchy|structure|concept)\b/.test(text);
    const isTimelineContent = /\b(timeline|history|evolution|chronology|over time)\b/.test(text);
    const isStateContent = /\b(state|phase|mode|status)\b/.test(text);
    const isCompareContent = /\b(compare|versus|vs|difference|contrast)\b/.test(text);

    const needsDiagram = layoutTypesWithDiagrams.includes(slide.layout) ||
      isProcessContent || isHierarchyContent || isTimelineContent || isStateContent || isCompareContent;

    if (needsDiagram) {
      const outlineSlide = {
        id: slide.id,
        order: slide.order,
        title: slide.title,
        layoutType: slide.layout,
        keyPoints: slide.bullets,
        sourceCitations: slide.citations,
        estimatedMinutes: slide.estimatedMinutes,
      } satisfies Parameters<typeof generateMermaidDiagram>[0];

      const mermaidDiagram = await generateMermaidDiagram(outlineSlide);
      if (mermaidDiagram && mermaidDiagram.code) {
        return {
          ...slide,
          mermaidCode: mermaidDiagram.code,
          mermaidType: mermaidDiagram.type,
          suggestedVisual: undefined,
        };
      }
    }

    return slide;
  } catch (error) {
    console.warn(`Failed to auto-fill visual for slide ${slide.id}:`, error);
    return slide;
  }
}

async function safeReportProgress(
  onProgress: SlideGenerationInput["onProgress"],
  update: SlideGenerationProgressUpdate,
): Promise<void> {
  if (!onProgress) return;
  try {
    await onProgress(update);
  } catch (error) {
    // Progress is diagnostics, never a reason to abort a paid generation run.
    console.error("Failed to persist slide generation progress:", error);
  }
}

export async function generateSlideDeck(
  input: SlideGenerationInput,
): Promise<SlideGenerationResult> {
  const { uid, projectId, outline, intake, gapAnswers, onProgress } = input;

  const totalSlides = outline.slides.length;
  if (totalSlides === 0) {
    throw new Error("The approved outline has no slides to generate.");
  }

  const totalBatches = Math.ceil(totalSlides / SLIDE_BATCH_SIZE);

  const allSourceIds = [
    ...new Set(
      outline.slides.flatMap((slide) =>
        slide.sourceCitations.map((citation) => citation.sourceId),
      ),
    ),
  ];

  const [chunks, providers] = await Promise.all([
    allSourceIds.length > 0
      ? getChunksBySourceIds(uid, projectId, allSourceIds)
      : Promise.resolve([]),
    getProjectEmbeddingProviders(uid, projectId),
  ]);

  const query = `${outline.title} ${outline.learningObjectives.join(" ")} ${outline.slides
    .map((slide) => slide.title)
    .join(" ")}`.slice(0, 600);
  const queryEmbeddings = await embedQueryForProviders(query, providers);

  const semanticMatches = await searchChunks({
    projectId,
    uid,
    queryEmbeddings,
    topK: MAX_RETRIEVED_PASSAGES,
    minScore: 0.15,
  });

  const citedPassages = outline.slides.flatMap((slide) =>
    selectPassagesForCitations(slide.sourceCitations, chunks, {
      maxPerCitation: 1,
      maxTotal: 8,
    }).map((match) => match.chunk as RetrievedChunk),
  );

  const allPassages = dedupePassages([
    ...citedPassages,
    ...semanticMatches,
  ]).slice(0, MAX_RETRIEVED_PASSAGES);

  if (allPassages.length === 0) {
    throw new Error(
      "No source passages available for slide generation. Add or re-process sources first.",
    );
  }

  const mergedSlides: Slide[] = [];
  const warnings: string[] = [];
  const batchProviders: string[] = [];
  const batchModels: string[] = [];

  for (let batchIndex = 0; batchIndex < totalBatches; batchIndex += 1) {
    const batchStart = batchIndex * SLIDE_BATCH_SIZE;
    const batch = outline.slides.slice(
      batchStart,
      batchStart + SLIDE_BATCH_SIZE,
    );
    const batchPassages = passagesForBatch(batch, allPassages);

    let batchSlides: Slide[] = [];

    try {
      const generated = await generateBatch(
        outline,
        batch,
        batchIndex,
        totalBatches,
        intake,
        gapAnswers,
        batchPassages,
      );
      batchSlides = generated.slides;
      batchProviders.push(generated.provider);
      batchModels.push(generated.model);
    } catch (error) {
      const message = errorMessage(error);
      const slideRange = `${batchStart + 1}-${batchStart + batch.length}`;
      warnings.push(
        `${message}. Slides ${slideRange} used the approved outline content instead.`,
      );
      console.warn(
        `Slide generation ${message}. Falling back to outline content for slides ${slideRange}.`,
      );
    }

    const generatedById = new Map(
      batchSlides.map((slide) => [slide.id, slide]),
    );

    batch.forEach((outlineSlide, offset) => {
      const generated =
        generatedById.get(outlineSlide.id) ?? batchSlides[offset] ?? null;
      mergedSlides.push(
        mergeBatchSlide(
          generated,
          outlineSlide,
          mergedSlides.length,
          allPassages,
        ),
      );
    });

    await safeReportProgress(onProgress, {
      stage: "generating",
      slidesCompleted: mergedSlides.length,
      totalSlides,
      currentBatch: batchIndex + 1,
      totalBatches,
    });
  }

  if (batchProviders.length === 0) {
    throw new Error(
      `Slide generation failed on every batch. ${warnings[0] ?? "No provider returned a usable response."}`,
    );
  }

  // Auto-fill missing visuals for all slides
  const slidesWithVisuals: Slide[] = [];
  for (const slide of mergedSlides) {
    const slideWithVisuals = await autoFillSlideVisuals(slide, uid, projectId);
    slidesWithVisuals.push(slideWithVisuals);
  }

  await safeReportProgress(onProgress, {
    stage: "saving",
    slidesCompleted: totalSlides,
    totalSlides,
    currentBatch: totalBatches,
    totalBatches,
  });

  const subtitle = intake.context.unitOrChapter?.trim();
  const deck: SlideDeck = {
    deckId: `deck-${randomUUID()}`,
    outlineId: outline.id,
    title: outline.title,
    ...(subtitle ? { subtitle: subtitle.slice(0, 300) } : {}),
    slides: slidesWithVisuals,
  };

  const parsed = SlideDeckSchema.safeParse(deck);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      issue
        ? `Assembled deck failed validation: ${issue.path.join(".") || "deck"}: ${issue.message}`
        : "Assembled deck failed validation.",
    );
  }

  const providersUsed = [...new Set(batchProviders)];
  const modelsUsed = [...new Set(batchModels)];

  return {
    deck: parsed.data,
    provider: providersUsed.length === 1 ? providersUsed[0] : "mixed",
    model: modelsUsed.join(", "),
    passagesUsed: allPassages.length,
    warnings,
  };
}

function buildSlidePrompt(
  slide: Slide,
  instruction: string,
  passages: RetrievedChunk[],
  subject: string,
  intake?: TeacherIntake,
  gapAnswers: GapAnswer[] = [],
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
    .filter((gap) => gap.answer && gap.answer.trim())
    .map((gap) => `Q: ${gap.questionId}\nA: ${gap.answer}`)
    .join("\n\n");

  const layoutGuidance: Record<LayoutType, string> = {
    Title: "Title slide: title + subtitle only. No bullets.",
    Agenda: "Agenda slide: 4-7 short bullet items covering the lecture flow.",
    Definition: "Definition slide: concise term + definition in subtitle, 3-5 supporting bullets.",
    ConceptDiagram: "Concept + Diagram: title, 3-5 bullets explaining the concept, and a compact mermaidCode flowchart (max 8 short-labeled nodes) for the right-hand panel.",
    WorkedExample: "Worked Example: title, problem statement in subtitle, step-by-step bullets, equation if applicable.",
    ComparisonTable: "Comparison Table: title, table with headers and 3-8 rows comparing criteria.",
    TwoColumn: "Two-Column: title, leftColumn and rightColumn arrays (3-6 items each) for parallel content.",
    Summary: "Summary slide: 5-7 high-level recap bullets, no new content.",
    ExamQA: "Exam Q&A: 3-5 likely exam questions as bullets, answers in speakerNotes.",
  };

  const contextLine = intake?.context
    ? `Lecture context: ${intake.context.unitOrChapter ?? intake.context.subject} (${intake.context.durationMinutes} minutes, ${intake.context.classLevel ?? "level not specified"})`
    : `Subject: ${subject}`;
  const audience = intake?.audience;
  const style = intake?.style;
  const examFocus = intake?.examFocus;

  return `You are an expert teaching assistant revising one slide of a university lecture deck.

${contextLine}
Audience: ${audience?.priorKnowledge ?? "not specified"}; weak areas: ${audience?.weakAreas ?? "none specified"}
Style: ${style?.approach ?? "mixed"} approach; ${style?.showDerivations ? "show derivations" : "skip derivations"}; ${style?.workedExamplesCount ?? 2} worked examples
Exam focus: ${examFocus?.marksWeightage ?? "not specified"}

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
    hasImage: Boolean(slide.image),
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
- Keep the slide face concise (~40 words max, excluding speaker notes).
- bullets: max 7, each at most 200 characters.
- leftColumn/rightColumn: max 7 items each, at most 300 characters.
- table: max 6 headers, max 12 rows, each cell at most 200 characters.
- speakerNotes: put explanations, derivations, and extended answers here (max 4000 characters).
- mermaidCode: valid Mermaid syntax for the given mermaidType. Use a compact flowchart TD or LR (max 8 nodes, short labels) so it fits beside the bullets on a 16:9 slide.
- The existing image is preserved automatically; do not invent image URLs.
- citations: 1-8 citations. Use ONLY sourceId and location values from passages above. Never invent sources.
- estimatedMinutes: integer 1-30.
- Preserve the slide's id, order, and layout.
- If the instruction asks to change the diagram, include a new mermaidCode and mermaidType.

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
  "table": {"headers": ["string"], "rows": [["string"]]},
  "equation": "optional string",
  "mermaidCode": "optional string",
  "mermaidType": "optional enum",
  "speakerNotes": "optional string",
  "citations": [{"sourceId": "string", "location": {"kind": "page", "page": 1}, "headingPath": ["string"]}],
  "estimatedMinutes": 3
}`;
}

export async function regenerateSlide(
  input: SingleSlideRegenerationInput,
): Promise<SingleSlideRegenerationResult> {
  const { uid, projectId, deck, slideId, instruction, intake } = input;

  const slide = deck.slides.find((candidate) => candidate.id === slideId);
  if (!slide) throw new Error("Slide not found in deck.");

  const sourceIds = [...new Set(slide.citations.map((citation) => citation.sourceId))];

  const [chunks, providers] = await Promise.all([
    sourceIds.length > 0
      ? getChunksBySourceIds(uid, projectId, sourceIds)
      : Promise.resolve([]),
    getProjectEmbeddingProviders(uid, projectId),
  ]);

  const query = [slide.title, ...slide.bullets, instruction]
    .join(" ")
    .slice(0, 600);
  const queryEmbeddings = await embedQueryForProviders(query, providers);

  const semanticMatches = await searchChunks({
    projectId,
    uid,
    queryEmbeddings,
    topK: MAX_RETRIEVED_PASSAGES,
    minScore: 0.15,
  });

  const citedPassages = selectPassagesForCitations(slide.citations, chunks, {
    maxPerCitation: 1,
    maxTotal: 8,
  }).map((match) => match.chunk as RetrievedChunk);

  const passages = dedupePassages([
    ...citedPassages,
    ...semanticMatches,
  ]).slice(0, MAX_RETRIEVED_PASSAGES);

  if (passages.length === 0) {
    throw new Error(
      "No source passages available for this slide. Add or re-process sources first.",
    );
  }

  let lastProblem = "";

  for (let attempt = 0; attempt < MAX_BATCH_ATTEMPTS; attempt += 1) {
    const retryNote =
      attempt > 0 && lastProblem
        ? `\n\nYour previous response was rejected: ${lastProblem}\nCorrect it and return one slide object.`
        : "";

    try {
      const result = await generateJson({
        systemInstruction: SLIDE_SYSTEM_PROMPT,
        prompt:
          buildSlidePrompt(
            slide,
            instruction,
            passages,
            deck.title,
            intake,
          ) + retryNote,
        temperature: 0.3,
        maxOutputTokens: 4096,
      });

      const rawSlide = extractSingleSlide(result.data);
      const repaired = rawSlide ? repairSlide(rawSlide) : null;

      if (!repaired) {
        lastProblem = "The response did not contain a valid slide object.";
        continue;
      }

      const regenerated: Slide = {
        ...repaired,
        id: slide.id,
        order: slide.order,
        layout: slide.layout,
        ...(repaired.mermaidCode
          ? { mermaidCode: repaired.mermaidCode }
          : slide.mermaidCode
            ? { mermaidCode: slide.mermaidCode }
            : {}),
        ...(repaired.mermaidType
          ? { mermaidType: repaired.mermaidType }
          : slide.mermaidType
            ? { mermaidType: slide.mermaidType }
            : {}),
        ...(repaired.image
          ? { image: repaired.image }
          : slide.image
            ? { image: slide.image }
            : {}),
        citations: reconcileCitations(
          repaired.citations,
          passages,
          slide.citations,
        ),
        estimatedMinutes: slide.estimatedMinutes,
      };

      return {
        slide: regenerated,
        provider: result.provider,
        model: result.model,
        passagesUsed: passages.length,
      };
    } catch (error) {
      lastProblem = errorMessage(error);
    }
  }

  throw new Error(
    `Slide regeneration failed after ${MAX_BATCH_ATTEMPTS} attempts: ${lastProblem || "unknown error"}`,
  );
}

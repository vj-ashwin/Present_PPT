import "server-only";

import {
  LAYOUT_TYPES,
  SlideOutlineSchema,
  repairOutline,
  type SlideOutline,
} from "@/lib/validation/outline-schema";
import { generateJson } from "@/lib/generation/provider";
import {
  getChunksBySourceIds,
  getProjectEmbeddingProviders,
  searchChunks,
  type RetrievedChunk,
} from "@/lib/retrieval/vector";
import { embedQueryForProviders } from "@/lib/retrieval/embedding";
import {
  reconcileCitations,
  selectPassagesForCitations,
} from "@/lib/retrieval/citations";
import { mergeRegeneratedSlide } from "./slide-merge";

const MAX_RETRIEVED_PASSAGES = 10;

// The slide id and order are owned by the outline, not the model.
const GeneratedSlideSchema = SlideOutlineSchema.omit({ id: true, order: true });

export interface SlideRegenerationInput {
  uid: string;
  projectId: string;
  slide: SlideOutline;
  instruction: string;
}

export interface SlideRegenerationResult {
  slide: SlideOutline;
  provider: string;
  model: string;
  passagesUsed: number;
}

function locationLabel(location: SlideOutline["sourceCitations"][number]["location"]): string {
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
  slide: SlideOutline,
  instruction: string,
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

  return `Revise exactly one slide from an existing lecture deck.

Current slide JSON:
${JSON.stringify(
  {
    title: slide.title,
    layoutType: slide.layoutType,
    keyPoints: slide.keyPoints,
    suggestedVisual: slide.suggestedVisual,
    notes: slide.notes,
    estimatedMinutes: slide.estimatedMinutes,
  },
  null,
  2,
)}

Professor's instruction for this revision:
"""${instruction}"""

Retrieved source passages:
${passagesBlock}

Rules:
- Keep the slide at roughly 40 words on its face.
- keyPoints: max 5 bullets, each at most 8 words and 200 characters.
- Put longer explanations in "notes" (speaker notes) instead of the bullets.
- layoutType must be one of: ${LAYOUT_TYPES.join(", ")}.
- suggestedVisual is optional; describe a useful diagram or photo in one sentence.
- sourceCitations: 1 to 6 citations. Use only sourceId and location values shown above. Never invent a source or page.
- estimatedMinutes: an integer from 1 to 30.

Respond with a single JSON object only:
{
  "title": "string",
  "layoutType": "one of the allowed layouts",
  "keyPoints": ["string"],
  "suggestedVisual": "optional string",
  "notes": "optional speaker notes",
  "sourceCitations": [
    {
      "sourceId": "string",
      "location": { "kind": "page", "page": 1 },
      "headingPath": ["string"]
    }
  ],
  "estimatedMinutes": 3
}`;
}

const SLIDE_SYSTEM_PROMPT = `You are an expert teaching assistant revising one slide of a professor's lecture deck. Follow the professor's instruction exactly while keeping the slide concise and traceable to the supplied source passages. Return JSON only: no markdown fences, commentary, or reasoning outside the object.`;

export async function regenerateSlide(
  input: SlideRegenerationInput,
): Promise<SlideRegenerationResult> {
  const { uid, projectId, slide, instruction } = input;
  const query = [slide.title, ...slide.keyPoints, instruction]
    .join(" ")
    .slice(0, 600);

  const providers = await getProjectEmbeddingProviders(uid, projectId);
  const queryEmbeddings = await embedQueryForProviders(query, providers, uid);

  const [semanticMatches, citationChunks] = await Promise.all([
    searchChunks({
      projectId,
      uid,
      queryEmbeddings,
      topK: MAX_RETRIEVED_PASSAGES,
      minScore: 0.15,
    }),
    slide.sourceCitations.length > 0
      ? getChunksBySourceIds(uid, projectId, [
          ...new Set(slide.sourceCitations.map((citation) => citation.sourceId)),
        ])
      : Promise.resolve([]),
  ]);

  const citedPassages = selectPassagesForCitations(
    slide.sourceCitations,
    citationChunks,
    { maxPerCitation: 1, maxTotal: 6 },
  ).map((match) => match.chunk as RetrievedChunk);

  const passages = dedupePassages([
    ...citedPassages,
    ...semanticMatches,
  ]).slice(0, MAX_RETRIEVED_PASSAGES);

  if (passages.length === 0) {
    throw new Error(
      "No source passages are available for this slide. Add or re-process a source first.",
    );
  }

  const result = await generateJson({
    systemInstruction: SLIDE_SYSTEM_PROMPT,
    prompt: buildSlidePrompt(slide, instruction, passages),
    temperature: 0.3,
    maxOutputTokens: 2048,
  }, uid);

  let parsed = GeneratedSlideSchema.safeParse(result.data);

  if (!parsed.success) {
    // One repair attempt for common model mistakes (missing fields, wrong
    // types) before surfacing a visible failure.
    const repaired = repairOutline({
      title: "Slide",
      learningObjectives: [],
      slides: [result.data],
    }) as { slides?: unknown[] };
    const repairedSlide = Array.isArray(repaired.slides)
      ? repaired.slides[0]
      : undefined;

    parsed = GeneratedSlideSchema.safeParse(repairedSlide);
  }

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      issue
        ? `The regenerated slide did not match the required schema: ${issue.path.join(".") || "slide"}: ${issue.message}`
        : "The regenerated slide did not match the required schema. Try again.",
    );
  }

  const generated = parsed.data;

  return {
    slide: mergeRegeneratedSlide(
      slide,
      generated,
      reconcileCitations(
        generated.sourceCitations,
        passages,
        slide.sourceCitations,
      ),
    ),
    provider: result.provider,
    model: result.model,
    passagesUsed: passages.length,
  };
}

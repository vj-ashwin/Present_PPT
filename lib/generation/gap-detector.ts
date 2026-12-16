import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import {
  GapDetectionSchema,
  type GapDetectionResult,
  type GapQuestion,
} from "@/lib/validation/intake-schema";
import { generateJson } from "./provider";

const GAP_AREAS = new Set<string>([
  "context",
  "audience",
  "style",
  "exam_focus",
  "notation",
  "depth",
  "examples",
]);

const RawGapQuestionSchema = z.object({
  area: z.string().nullish(),
  question: z.string().nullish(),
  why: z.string().nullish(),
  options: z.array(z.string()).nullish(),
  sourceEvidence: z.array(z.string()).nullish(),
});

const RawGapResponseSchema = z.object({
  questions: z.array(z.unknown()).nullish(),
  summary: z.string().nullish(),
});

const GAP_SYSTEM_PROMPT = `You are a teaching-assistant AI helping a professor prepare a lecture deck.

The professor has uploaded source material (textbook chapters, notes, videos, articles) and specified a topic. Your job is to inspect the retrieved source passages for this topic and identify any pedagogical ambiguities, conflicting treatments, notation differences, or missing context that the professor should clarify before an outline is generated.

Return a single JSON object with up to 6 targeted clarifying questions. Each question must:
- Target a specific ambiguity (for example, "The sources use both Newton and Leibniz notation for derivatives; which should the deck follow?")
- Explain WHY it matters for the lecture
- Provide 2-5 concrete options the professor can choose from
- Cite the specific source passages (by sourceId and location snippet) that motivate the question when possible

Only generate questions where the sources actually contain multiple treatments or genuine ambiguity. Do NOT ask generic questions. If the sources are consistent and complete for the topic, return an empty questions array.

Respond with JSON only. Do not include markdown fences, commentary, or reasoning outside the JSON object.

Schema:
{
  "questions": [
    {
      "area": "notation|depth|examples|context|audience|style|exam_focus",
      "question": "string (max 300 characters)",
      "why": "string (max 300 characters)",
      "options": ["string", "string"],
      "sourceEvidence": ["sourceId:location snippet"]
    }
  ],
  "summary": "optional brief summary of what the sources cover for this topic"
}`;

function cleanText(
  value: string | null | undefined,
  fallback: string,
  maxLength: number,
): string {
  const trimmed = value?.trim();
  return (trimmed || fallback).slice(0, maxLength);
}

function cleanList(
  values: string[] | null | undefined,
  maxItems: number,
  maxLength: number,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const value of values ?? []) {
    const trimmed = value.trim();
    if (!trimmed) continue;

    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    result.push(trimmed.slice(0, maxLength));

    if (result.length >= maxItems) break;
  }

  return result;
}

function normalizeArea(value: string | null | undefined): GapQuestion["area"] {
  const normalized = value
    ?.trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  if (normalized && GAP_AREAS.has(normalized)) {
    return normalized as GapQuestion["area"];
  }

  return "context";
}

function normalizeQuestion(
  raw: z.infer<typeof RawGapQuestionSchema>,
): GapQuestion | null {
  const question = raw.question?.trim();
  if (!question) return null;

  // Hash the text so saved answers follow the same question across repeated
  // detections instead of binding to a positional ID.
  const questionId = `gap-${createHash("sha1")
    .update(question)
    .digest("hex")
    .slice(0, 12)}`;

  return {
    questionId,
    area: normalizeArea(raw.area),
    question: question.slice(0, 300),
    why: cleanText(
      raw.why,
      "This detail affects how the lecture should be framed.",
      300,
    ),
    options: cleanList(raw.options, 5, 120),
    sourceEvidence: cleanList(raw.sourceEvidence, 10, 500),
  };
}

export interface GapDetectionOptions {
  deadlineAt?: number;
  requestId?: string;
}

export async function detectGaps(
  topic: string,
  chunks: { text: string; sourceId: string; location: Record<string, unknown> }[],
  uid?: string,
  options?: GapDetectionOptions,
): Promise<GapDetectionResult> {
  if (chunks.length === 0) {
    return { questions: [], summary: "No source material found for this topic." };
  }

  const context = chunks
    .map(
      (chunk, index) =>
        `[${index + 1}] sourceId=${chunk.sourceId} location=${JSON.stringify(chunk.location)}\n${chunk.text.slice(0, 800)}`,
    )
    .join("\n\n---\n\n");

  const generation = await generateJson({
    systemInstruction: GAP_SYSTEM_PROMPT,
    prompt: `Topic: "${topic}"

Retrieved source passages:
${context}

Respond with JSON only.`,
    temperature: 0.2,
    maxOutputTokens: 4096,
  }, {
    uid,
    deadlineAt: options?.deadlineAt,
    requestId: options?.requestId,
  });

  console.info(
    `Gap detection used ${generation.provider} (${generation.model}).`,
  );

  const raw = RawGapResponseSchema.safeParse(generation.data);
  if (!raw.success) {
    console.error("Gap detection returned an unexpected JSON shape.");
    throw new Error(
      "Gap detection returned an unexpected JSON shape. Try again.",
    );
  }

  const questions: GapQuestion[] = [];
  const seenQuestions = new Set<string>();

  for (const item of raw.data.questions ?? []) {
    const parsed = RawGapQuestionSchema.safeParse(item);
    if (!parsed.success) continue;

    const question = normalizeQuestion(parsed.data);
    if (!question) continue;

    const key = question.question.toLowerCase();
    if (seenQuestions.has(key)) continue;

    seenQuestions.add(key);
    questions.push(question);
    if (questions.length === 6) break;
  }

  const result = GapDetectionSchema.safeParse({
    questions,
    summary: raw.data.summary?.trim().slice(0, 500) || undefined,
  });

  if (!result.success) {
    console.error("Gap detection schema mismatch:", result.error.format());
    throw new Error("Gap detection returned malformed questions. Try again.");
  }

  return result.data;
}

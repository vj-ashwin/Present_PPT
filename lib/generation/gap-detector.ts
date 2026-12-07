import "server-only";

import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

const GENERATION_MODEL = "gemini-3.5-flash";
const RETRY_DELAYS_MS = [750, 2000, 4000];

let client: GoogleGenAI | undefined;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured on the server. Generation cannot proceed.",
    );
  }

  client ??= new GoogleGenAI({ apiKey });
  return client;
}

function isRetryable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("UNAVAILABLE") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.includes("503") ||
    message.includes("429") ||
    message.includes("high demand") ||
    message.includes("rate limit")
  );
}

function friendlyMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return "Gap detection failed.";
  }

  if (error.message.includes("RESOURCE_EXHAUSTED") || error.message.includes("429")) {
    return "Gemini quota was exceeded. Wait a moment and try again.";
  }

  if (error.message.includes("API key") || error.message.includes("API_KEY")) {
    return "The Gemini API key was rejected. Check GEMINI_API_KEY on the server.";
  }

  return "Gap detection failed. No questions were generated.";
}

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function generateWithRetry(ai: GoogleGenAI, prompt: string): Promise<string> {
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const response = await ai.models.generateContent({
        model: GENERATION_MODEL,
        contents: [{ text: prompt }],
        config: {
          responseMimeType: "application/json",
          temperature: 0.2,
        },
      });

      const rawText = response.text ?? "";
      if (!rawText) {
        throw new Error("Gemini returned empty response.");
      }
      return rawText;
    } catch (error) {
      const canRetry = attempt < RETRY_DELAYS_MS.length && isRetryable(error);

      if (!canRetry) {
        throw new Error(friendlyMessage(error));
      }

      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }

  throw new Error("Gap detection failed after retries. No questions were generated.");
}

const GapQuestionSchema = z.object({
  area: z.enum([
    "context",
    "audience",
    "style",
    "exam_focus",
    "notation",
    "depth",
    "examples",
  ]),
  question: z.string().min(1).max(300),
  why: z.string().min(1).max(300),
  options: z.array(z.string().min(1).max(120)).min(2).max(5),
  sourceEvidence: z.array(z.string()).min(1),
});

const GapResponseSchema = z.object({
  questions: z.array(GapQuestionSchema).max(6),
  summary: z.string().max(500).optional(),
});

export type GapQuestion = z.infer<typeof GapQuestionSchema>;
export type GapDetectionResult = z.infer<typeof GapResponseSchema>;

const GAP_DETECTION_PROMPT = `You are a teaching-assistant AI helping a professor prepare a lecture deck.

The professor has uploaded source material (textbook chapters, notes, videos, articles) and specified a topic. Your job is to inspect the retrieved source passages for this topic and identify any pedagogical ambiguities, conflicting treatments, notation differences, or missing context that the professor should clarify before an outline is generated.

Return a JSON object with up to 6 targeted clarifying questions. Each question must:
- Target a specific ambiguity (e.g., "The sources use both Newton and Leibniz notation for derivatives; which should the deck follow?")
- Explain WHY it matters for the lecture (e.g., "Notation consistency avoids confusing students during derivations.")
- Provide 2-5 concrete options the professor can choose from
- Cite the specific source passages (by sourceId and location snippet) that motivate the question

Only generate questions where the sources actually contain multiple treatments or genuine ambiguity. Do NOT ask generic questions. If the sources are consistent and complete for the topic, return an empty questions array.

Respond ONLY with valid JSON matching this schema:
{
  "questions": [
    {
      "area": "notation|depth|examples|context|audience|style|exam_focus",
      "question": "string",
      "why": "string",
      "options": ["string", ...],
      "sourceEvidence": ["sourceId:location snippet", ...]
    }
  ],
  "summary": "optional brief summary of what the sources cover for this topic"
}`;

export async function detectGaps(
  topic: string,
  chunks: { text: string; sourceId: string; location: Record<string, unknown> }[],
): Promise<GapDetectionResult> {
  if (chunks.length === 0) {
    return { questions: [], summary: "No source material found for this topic." };
  }

  const ai = getClient();

  const context = chunks
    .map(
      (chunk, index) =>
        `[${index + 1}] sourceId=${chunk.sourceId} location=${JSON.stringify(chunk.location)}\n${chunk.text.slice(0, 800)}`,
    )
    .join("\n\n---\n\n");

  const prompt = `${GAP_DETECTION_PROMPT}

Topic: "${topic}"

Retrieved source passages:
${context}

Respond with JSON only.`;

  const rawText = await generateWithRetry(ai, prompt);
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Gap detector returned invalid JSON.");
  }

  const result = GapResponseSchema.safeParse(parsed);
  if (!result.success) {
    console.error("Gap detection schema mismatch:", result.error.format());
    throw new Error("Gap detector returned malformed response.");
  }

  return result.data;
}
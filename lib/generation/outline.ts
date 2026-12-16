import "server-only";

import { z } from "zod";
import {
  OutlineSchema,
  validateOutline,
  repairOutline,
  type Outline,
  type SlideOutline,
} from "@/lib/validation/outline-schema";
import { generateJson } from "@/lib/generation/provider";
import {
  searchChunks,
  getProjectEmbeddingProviders,
} from "@/lib/retrieval/vector";
import { embedQueryForProviders } from "@/lib/retrieval/embedding";
import type { TeacherIntake } from "@/lib/validation/intake-schema";
import type { GapAnswer } from "@/lib/validation/intake-schema";

const LAYOUT_TYPES = [
  "Title",
  "Definition",
  "ConceptDiagram",
  "FormulaExample",
  "ComparisonTable",
  "Flowchart",
  "Summary",
  "ExamQA",
] as const;

const OUTLINE_SYSTEM_PROMPT = `You are an expert teaching assistant helping a professor create a lecture slide outline.

Given the professor's structured intake preferences, answered gap questions, and retrieved source passages, generate a detailed slide outline that follows the specified pedagogical approach and constraints.

CRITICAL CONSTRAINTS:
- Exactly the number of slides the professor requested (or within the recommended range).
- Each slide: ~40 words max, max 5 bullet points, max 8 words per bullet point.
- Every slide MUST cite specific sources using the provided citation format.
- Layout types are strictly limited to: Title, Definition, ConceptDiagram, FormulaExample, ComparisonTable, Flowchart, Summary, ExamQA.
- Use the intake preferences: approach (theory_first/problem_first/mixed), worked examples count, show derivations, exam focus.
- Incorporate the professor's gap answers to resolve ambiguities.

RESPOND WITH A SINGLE JSON OBJECT MATCHING THIS SCHEMA:
{
  "title": "string (max 200 chars)",
  "learningObjectives": ["string (max 300 chars)", ... max 5],
  "slides": [
    {
      "id": "string (unique, e.g., slide-1)",
      "order": 0,
      "title": "string (max 200 chars)",
      "layoutType": "Title|Definition|ConceptDiagram|FormulaExample|ComparisonTable|Flowchart|Summary|ExamQA",
      "keyPoints": ["string (max 200 chars)", ... max 5],
      "suggestedVisual": "optional string (max 500 chars) describing a diagram/visual to generate",
      "sourceCitations": [
        {
          "sourceId": "string",
          "location": { "kind": "page", "page": number } | { "kind": "timestamp", "seconds": number } | { "kind": "url", "url": "string" },
          "headingPath": ["string", ...]
        }
      ],
      "estimatedMinutes": 3
    }
  ]
}

DO NOT include markdown fences, commentary, or reasoning outside the JSON object.
`;

interface OutlineGenerationInput {
  uid: string;
  projectId: string;
  intake: TeacherIntake;
  gapAnswers: GapAnswer[];
  topic: string;
  deadlineAt?: number;
  requestId?: string;
}

function buildOutlinePrompt(input: OutlineGenerationInput, chunks: { text: string; sourceId: string; location: Record<string, unknown>; headingPath: string[] }[]): string {
  const { intake, gapAnswers, topic } = input;
  const { context, audience, style, examFocus } = intake;

  let prompt = `Topic: "${topic}"\n\n`;

  // Intake context
  prompt += `Subject: ${context.subject}\n`;
  if (context.unitOrChapter) prompt += `Unit/Chapter: ${context.unitOrChapter}\n`;
  if (context.classLevel) prompt += `Class Level: ${context.classLevel}\n`;
  prompt += `Lecture Duration: ${context.durationMinutes} minutes\n`;
  if (context.syllabusOrExamBoard) prompt += `Syllabus/Exam Board: ${context.syllabusOrExamBoard}\n`;

  // Audience
  if (audience) {
    if (audience.priorKnowledge) prompt += `Prior Knowledge: ${audience.priorKnowledge}\n`;
    if (audience.weakAreas) prompt += `Weak Areas: ${audience.weakAreas}\n`;
    if (audience.language) prompt += `Language: ${audience.language}\n`;
  }

  // Style
  if (style) {
    if (style.approach) prompt += `Approach: ${style.approach}\n`;
    if (style.showDerivations) prompt += `Show Derivations: yes\n`;
    if (typeof style.workedExamplesCount === "number") prompt += `Worked Examples: ${style.workedExamplesCount}\n`;
  }

  // Exam Focus
  if (examFocus) {
    if (examFocus.marksWeightage) prompt += `Marks Weightage: ${examFocus.marksWeightage}\n`;
    if (examFocus.previousYearQuestions) prompt += `Previous Year Questions: ${examFocus.previousYearQuestions}\n`;
    if (examFocus.frequentlyAskedTopics) prompt += `Frequently Asked Topics: ${examFocus.frequentlyAskedTopics}\n`;
  }

  // Gap answers
  if (gapAnswers.length > 0) {
    prompt += "\n--- Professor's Clarifications ---\n";
    for (const answer of gapAnswers) {
      prompt += `Q: ${answer.questionId} - A: ${answer.answer}\n`;
    }
  }

  // Source passages
  prompt += "\n--- Retrieved Source Passages ---\n";
  for (const [index, chunk] of chunks.entries()) {
    const loc = chunk.location as { kind: string; page?: number; seconds?: number; url?: string };
    let locStr = "";
    if (loc.kind === "page") locStr = `page ${loc.page}`;
    else if (loc.kind === "timestamp") locStr = `timestamp ${loc.seconds}s`;
    else if (loc.kind === "url") locStr = loc.url ?? "";

    prompt += `[${index + 1}] sourceId=${chunk.sourceId} location=${locStr} headingPath=${JSON.stringify(chunk.headingPath)}\n${chunk.text.slice(0, 1000)}\n\n`;
  }

  // Slide count guidance
  const recommended = Math.round(context.durationMinutes * 0.3); // ~3 min per slide
  const targetSlides = Math.max(8, Math.min(30, recommended));
  prompt += `\nTarget slide count: ${targetSlides} slides (${context.durationMinutes} minutes ÷ ~3 min/slide).\n`;

  prompt += "\nRespond with JSON only matching the schema.";

  return prompt;
}

export async function generateOutline(input: OutlineGenerationInput): Promise<Outline> {
  const { uid, projectId, intake, gapAnswers, topic } = input;

  // Embed query and retrieve relevant chunks
  const providers = await getProjectEmbeddingProviders(uid, projectId);
  const queryEmbeddings = await embedQueryForProviders(topic, providers, uid);

  const chunks = await searchChunks({
    projectId,
    uid,
    queryEmbeddings,
    topK: 25,
    minScore: 0.22,
  });

  // Build the generation prompt
  const prompt = buildOutlinePrompt(input, chunks);

  // Generate with fallback
  const result = await generateJson({
    systemInstruction: OUTLINE_SYSTEM_PROMPT,
    prompt,
    temperature: 0.2,
    maxOutputTokens: 8192,
  }, {
    uid,
    deadlineAt: input.deadlineAt,
    requestId: input.requestId,
  });

  console.info(`Outline generation used ${result.provider} (${result.model}).`);

  // First validation attempt
  let outline: Outline;
  try {
    outline = validateOutline(result.data);
  } catch (firstError) {
    // One automatic repair retry
    console.warn(`Outline validation failed, attempting repair: ${firstError instanceof Error ? firstError.message : firstError}`);
    
    const repaired = repairOutline(result.data);
    try {
      outline = validateOutline(repaired);
    } catch (secondError) {
      console.error(`Outline repair failed: ${secondError instanceof Error ? secondError.message : secondError}`);
      throw new Error(
        `The generated outline did not match the required schema. ${secondError instanceof Error ? secondError.message : "Try again."}`
      );
    }
  }

  // Ensure slide IDs are unique and orders are sequential
  const seenIds = new Set<string>();
  outline.slides = outline.slides.map((slide, index) => {
    let id = slide.id;
    if (!id || seenIds.has(id)) {
      id = `slide-${index + 1}-${Date.now().toString(36).slice(-4)}`;
    }
    seenIds.add(id);
    return { ...slide, id, order: index };
  });

  // Sanity check: at least one slide, within bounds
  if (outline.slides.length === 0) {
    throw new Error("Generated outline has no slides. Try again.");
  }
  if (outline.slides.length > 30) {
    outline.slides = outline.slides.slice(0, 30);
  }

  return outline;
}

export async function generateOutlineWithHistory(
  input: OutlineGenerationInput,
  previousOutlines: Outline[]
): Promise<Outline> {
  // For now, just generate fresh. Later we could pass previous versions to the LLM.
  return generateOutline(input);
}
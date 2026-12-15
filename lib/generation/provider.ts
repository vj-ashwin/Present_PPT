import "server-only";

import { GoogleGenAI } from "@google/genai";
import { loadByokKeys } from "@/lib/auth/byok";

export type GenerationProviderName = "gemini" | "nvidia";

export interface GenerationRequest {
  prompt: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  json?: boolean;
}

export interface GenerationResult {
  text: string;
  provider: GenerationProviderName;
  model: string;
  fallbackReason?: string;
}

export interface JsonGenerationResult extends GenerationResult {
  data: unknown;
}

export interface TextGenerationProvider {
  readonly name: GenerationProviderName;
  readonly model: string;
  generate(request: GenerationRequest): Promise<string>;
}

export interface GenerationConfig {
  geminiModel: string;
  nvidiaModel: string;
  nvidiaBaseUrl: string;
  hasGeminiKey: boolean;
  hasNvidiaKey: boolean;
}

// gemini-2.5-flash was retired for new API keys; 3.5-flash-lite is the
// replacement named by the API's 404 response and supports structured JSON.
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
// Verified available on the NIM endpoint. The suggested deepseek-v3.2 and
// nemotron-super-120b IDs return 404 for this API key, and the Lightning
// reasoning model often returns an empty result after a long reasoning pass.
const DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-bolt-e4b";
const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
// Keep the two legs inside the route's 60-second budget: a hung Gemini call
// must not leave the NVIDIA fallback without time to answer.
const GEMINI_TIMEOUT_MS = 15_000;
const NVIDIA_TIMEOUT_MS = 40_000;

// A missing Gemini model (404) or an invalid key (401/403) will not recover
// during a request, so stop paying the round-trip cost for a few minutes.
const GEMINI_HARD_COOLDOWN_MS = 5 * 60_000;
const GEMINI_TRANSIENT_COOLDOWN_MS = 30_000;

let geminiCooldownUntil = 0;
let geminiCooldownReason = "";

let geminiClient: GoogleGenAI | undefined;
let geminiClientApiKey: string | undefined;

class NvidiaRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "NvidiaRequestError";
  }
}

interface NvidiaMessage {
  role: "system" | "user";
  content: string;
}

interface NvidiaChatResponse {
  choices?: {
    finish_reason?: string;
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
  }[];
  error?: { message?: string };
}

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  if (!value) return undefined;
  return value.replace(/^["']|["']$/g, "");
}

function isGeminiModel(model: string): boolean {
  return model.toLowerCase().includes("gemini");
}

function looksLikeNvidiaModel(model: string): boolean {
  return model.includes("/") && !isGeminiModel(model);
}

export function getGenerationConfig(): GenerationConfig {
  const configuredGemini = readEnv("GEMINI_MODEL");
  const configuredNvidia = readEnv("NVIDIA_MODEL");

  // If GEMINI_MODEL was accidentally pointed at an NVIDIA model, preserve the
  // intent by using it for the NVIDIA leg instead of sending it to Google.
  const nvidiaFromGemini =
    configuredGemini && looksLikeNvidiaModel(configuredGemini)
      ? configuredGemini
      : undefined;

  return {
    geminiModel:
      configuredGemini && isGeminiModel(configuredGemini)
        ? configuredGemini
        : DEFAULT_GEMINI_MODEL,
    nvidiaModel:
      configuredNvidia ?? nvidiaFromGemini ?? DEFAULT_NVIDIA_MODEL,
    nvidiaBaseUrl: (readEnv("NVIDIA_BASE_URL") ?? DEFAULT_NVIDIA_BASE_URL).replace(
      /\/+$/,
      "",
    ),
    hasGeminiKey: Boolean(readEnv("GEMINI_API_KEY")),
    hasNvidiaKey: Boolean(readEnv("NVIDIA_API_KEY")),
  };
}

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (!geminiClient || geminiClientApiKey !== apiKey) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: GEMINI_TIMEOUT_MS },
    });
    geminiClientApiKey = apiKey;
  }
  return geminiClient;
}

function errorStatus(error: unknown): number | undefined {
  if (error && typeof error === "object") {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") return status;
    if (typeof status === "string" && /^\d{3}$/.test(status)) {
      return Number(status);
    }
  }

  const message = error instanceof Error ? error.message : String(error);
  const match =
    message.match(/"code"\s*:\s*(\d{3})/) ??
    message.match(/\b(4\d{2}|5\d{2})\b/);
  return match ? Number(match[1]) : undefined;
}

function errorSummary(error: unknown): string {
  if (!(error instanceof Error)) {
    return "Unknown error.";
  }

  const status = errorStatus(error);
  const message = error.message.replace(/\s+/g, " ").trim().slice(0, 400);
  return status ? `${status}: ${message}` : message || "Unknown error.";
}

function noteGeminiFailure(error: unknown): void {
  const status = errorStatus(error);

  if (status === 401 || status === 403 || status === 404) {
    geminiCooldownUntil = Date.now() + GEMINI_HARD_COOLDOWN_MS;
    geminiCooldownReason = `Gemini returned ${status}`;
    return;
  }

  if (status === 429 || status === 500 || status === 503) {
    geminiCooldownUntil = Date.now() + GEMINI_TRANSIENT_COOLDOWN_MS;
    geminiCooldownReason = `Gemini returned ${status}`;
  }
}

function noteGeminiSuccess(): void {
  geminiCooldownUntil = 0;
  geminiCooldownReason = "";
}

function geminiSkipReason(): string {
  return (
    geminiCooldownReason ||
    "Gemini is cooling down after a recent failure."
  );
}

class GeminiProvider implements TextGenerationProvider {
  readonly name = "gemini" as const;

  constructor(
    private readonly apiKey: string,
    readonly model: string,
  ) {}

  async generate(request: GenerationRequest): Promise<string> {
    const ai = getGeminiClient(this.apiKey);
    const response = await ai.models.generateContent({
      model: this.model,
      contents: request.prompt,
      config: {
        ...(request.systemInstruction
          ? { systemInstruction: request.systemInstruction }
          : {}),
        temperature: request.temperature ?? 0.2,
        maxOutputTokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        responseMimeType: request.json ? "application/json" : "text/plain",
      },
    });

    const text = response.text?.trim();
    if (!text) {
      throw new Error("Gemini returned an empty response.");
    }

    return text;
  }
}

class NvidiaProvider implements TextGenerationProvider {
  readonly name = "nvidia" as const;

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl: string,
  ) {}

  async generate(request: GenerationRequest): Promise<string> {
    const messages: NvidiaMessage[] = [];

    if (request.systemInstruction) {
      messages.push({ role: "system", content: request.systemInstruction });
    }
    messages.push({ role: "user", content: request.prompt });

    let response: Response;

    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          temperature: request.temperature ?? 0.2,
          max_tokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          stream: false,
          ...(request.json
            ? { response_format: { type: "json_object" } }
            : {}),
        }),
        signal: AbortSignal.timeout(NVIDIA_TIMEOUT_MS),
      });
    } catch (error) {
      const message =
        error instanceof Error && error.name === "TimeoutError"
          ? "Request timed out after 45 seconds."
          : error instanceof Error
            ? error.message
            : "Network request failed.";
      throw new NvidiaRequestError(0, message);
    }

    const raw = await response.text();

    if (!response.ok) {
      let detail = raw.slice(0, 400);
      try {
        const parsed = JSON.parse(raw) as NvidiaChatResponse;
        detail = parsed.error?.message ?? detail;
      } catch {
        // The raw body is already a useful, truncated error message.
      }
      throw new NvidiaRequestError(
        response.status,
        detail || `NVIDIA returned HTTP ${response.status}.`,
      );
    }

    let data: NvidiaChatResponse;
    try {
      data = JSON.parse(raw) as NvidiaChatResponse;
    } catch {
      throw new NvidiaRequestError(
        0,
        "NVIDIA returned a non-JSON HTTP response.",
      );
    }

    const choice = data.choices?.[0];
    const content =
      typeof choice?.message?.content === "string"
        ? choice.message.content.trim()
        : "";
    const reasoning =
      typeof choice?.message?.reasoning_content === "string"
        ? choice.message.reasoning_content.trim()
        : "";
    const text = content || reasoning;

    if (!text) {
      if (choice?.finish_reason === "length") {
        throw new NvidiaRequestError(
          0,
          "NVIDIA response was truncated before it produced an answer.",
        );
      }
      throw new NvidiaRequestError(0, "NVIDIA returned an empty response.");
    }

    return text;
  }
}

/**
 * Tries Gemini first, then NVIDIA NIM. Any Gemini failure (missing model,
 * quota, outage, empty output) falls through so generation is never blocked by
 * a single provider's availability.
 */
export async function generateWithFallback(
  request: GenerationRequest,
  uid?: string,
): Promise<GenerationResult> {
  const config = getGenerationConfig();
  const failures: string[] = [];
  const byok = uid ? await loadByokKeys(uid) : {};
  const geminiKey = byok.geminiApiKey ?? readEnv("GEMINI_API_KEY");

  if (geminiKey) {
    if (Date.now() < geminiCooldownUntil) {
      failures.push(`Gemini skipped: ${geminiSkipReason()}.`);
    } else {
      try {
        const provider = new GeminiProvider(geminiKey, config.geminiModel);
        const text = await provider.generate(request);
        noteGeminiSuccess();
        return { text, provider: "gemini", model: config.geminiModel };
      } catch (error) {
        const summary = errorSummary(error);
        failures.push(`Gemini (${config.geminiModel}): ${summary}`);
        noteGeminiFailure(error);
        console.warn(
          `Gemini generation failed; trying NVIDIA NIM. ${summary}`,
        );
      }
    }
  } else {
    failures.push("Gemini: GEMINI_API_KEY is not configured.");
  }

  const nvidiaKey = byok.nvidiaApiKey ?? readEnv("NVIDIA_API_KEY");
  if (!nvidiaKey) {
    failures.push("NVIDIA: NVIDIA_API_KEY is not configured.");
    throw new Error(
      `No text-generation provider is available. ${failures.join(" ")}`,
    );
  }

  try {
    const provider = new NvidiaProvider(
      nvidiaKey,
      config.nvidiaModel,
      config.nvidiaBaseUrl,
    );
    const text = await provider.generate(request);
    return {
      text,
      provider: "nvidia",
      model: config.nvidiaModel,
      fallbackReason: failures[0],
    };
  } catch (error) {
    const summary = errorSummary(error);
    failures.push(`NVIDIA (${config.nvidiaModel}): ${summary}`);
    throw new Error(
      `Text generation failed on every provider. ${failures.join(" ")}`,
    );
  }
}

function balancedObjectAt(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const character = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
      continue;
    }

    if (character === "{") {
      depth += 1;
      continue;
    }

    if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }

  return null;
}

/**
 * Extracts the first valid JSON object from model output. Handles markdown
 * fences and reasoning models that prepend a chain of thought.
 */
export function extractJsonObject(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced?.[1] ?? text;

  for (
    let start = source.indexOf("{");
    start !== -1;
    start = source.indexOf("{", start + 1)
  ) {
    const candidate = balancedObjectAt(source, start);
    if (!candidate) continue;

    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // Try the next opening brace; reasoning text may contain stray braces.
    }
  }

  throw new Error("The model returned text that did not contain valid JSON.");
}

export async function generateJson(
  request: GenerationRequest,
  uid?: string,
): Promise<JsonGenerationResult> {
  const result = await generateWithFallback({ ...request, json: true }, uid);
  const jsonText = extractJsonObject(result.text);

  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error("The model returned invalid JSON.");
  }

  return { ...result, data };
}

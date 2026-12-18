import { GoogleGenAI } from "@google/genai";
import { ProviderRequestError } from "@/lib/generation/provider-errors";
import type {
  GenerationRequest,
  TextGenerationProvider,
} from "@/lib/generation/provider-types";

export const GEMINI_ATTEMPT_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

let geminiClient: GoogleGenAI | undefined;
let geminiClientApiKey: string | undefined;

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (!geminiClient || geminiClientApiKey !== apiKey) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: GEMINI_ATTEMPT_TIMEOUT_MS,
        // Our provider loop owns retries and the deadline; disable the SDK's
        // built-in five-attempt retry so it cannot double-retry or overshoot.
        retryOptions: { attempts: 1 },
      },
    });
    geminiClientApiKey = apiKey;
  }
  return geminiClient;
}

export class GeminiProvider implements TextGenerationProvider {
  readonly name = "gemini" as const;

  constructor(
    private readonly apiKey: string,
    readonly model: string,
  ) {}

  async generate(request: GenerationRequest, signal?: AbortSignal): Promise<string> {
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
        ...(signal ? { abortSignal: signal } : {}),
      },
    });

    const text = response.text?.trim();
    if (!text) {
      throw new ProviderRequestError(
        null,
        "EMPTY_RESPONSE",
        "Gemini returned an empty response.",
      );
    }

    return text;
  }
}

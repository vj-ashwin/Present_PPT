import {
  ProviderRequestError,
  parseRetryAfterValue,
} from "@/lib/generation/provider-errors";
import type {
  GenerationRequest,
  TextGenerationProvider,
} from "@/lib/generation/provider-types";

export const NVIDIA_ATTEMPT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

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
  error?: { message?: string; code?: string | number };
  detail?: string;
}

export class NvidiaProvider implements TextGenerationProvider {
  readonly name = "nvidia" as const;

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl: string,
  ) {}

  async generate(request: GenerationRequest, signal?: AbortSignal): Promise<string> {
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
          ...(request.json ? { response_format: { type: "json_object" } } : {}),
        }),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      const message =
        error instanceof Error && error.name === "TimeoutError"
          ? "NVIDIA request timed out."
          : error instanceof Error
            ? error.message
            : "Network request failed.";
      throw new ProviderRequestError(null, "NETWORK", message);
    }

    let raw: string;
    try {
      raw = await response.text();
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ProviderRequestError(
        null,
        "NETWORK",
        error instanceof Error ? error.message : "Could not read NVIDIA response.",
      );
    }

    if (!response.ok) {
      let detail = raw.slice(0, 400);
      try {
        const parsed = JSON.parse(raw) as NvidiaChatResponse;
        detail = parsed.error?.message ?? parsed.detail ?? detail;
      } catch {
        // The raw body is already a useful, truncated error message.
      }
      const retryAfter =
        parseRetryAfterValue(response.headers.get("retry-after")) ?? undefined;
      throw new ProviderRequestError(
        response.status,
        `HTTP_${response.status}`,
        detail || `NVIDIA returned HTTP ${response.status}.`,
        retryAfter,
      );
    }

    let data: NvidiaChatResponse;
    try {
      data = JSON.parse(raw) as NvidiaChatResponse;
    } catch {
      throw new ProviderRequestError(
        null,
        "INVALID_RESPONSE",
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
        throw new ProviderRequestError(
          null,
          "TRUNCATED_RESPONSE",
          "NVIDIA response was truncated before it produced an answer.",
        );
      }
      throw new ProviderRequestError(
        null,
        "EMPTY_RESPONSE",
        "NVIDIA returned an empty response.",
      );
    }

    return text;
  }
}

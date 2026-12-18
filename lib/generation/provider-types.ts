import type { GenerationProviderName } from "@/lib/generation/models";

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
  generate(request: GenerationRequest, signal?: AbortSignal): Promise<string>;
}

export interface GenerationCallOptions {
  uid?: string;
  /** Absolute epoch milliseconds by which the whole generation call must stop. */
  deadlineAt?: number;
  requestId?: string;
  signal?: AbortSignal;
  /** Test hook: overrides the base exponential backoff delay. */
  retryBaseDelayMs?: number;
}

export type ProviderFailureKind =
  | "retryable"
  | "model-missing"
  | "invalid-key"
  | "fatal";

export interface ClassifiedProviderError {
  kind: ProviderFailureKind;
  status: number | null;
  code: string;
  message: string;
  retryAfterSeconds: number | null;
}

export const PROVIDERS_BUSY_CODE = "PROVIDERS_BUSY";
export const INVALID_API_KEY_CODE = "INVALID_API_KEY";

export const PROVIDERS_BUSY_MESSAGE =
  "The AI service is busy right now. Your daily outline credit was not used. Please try again in a minute. Adding your own API key in Settings avoids the shared limits.";

export class ProvidersUnavailableError extends Error {
  readonly code = PROVIDERS_BUSY_CODE;
  readonly status = 503;
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds = 60) {
    super(PROVIDERS_BUSY_MESSAGE);
    this.name = "ProvidersUnavailableError";
    this.retryAfterSeconds =
      Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? Math.max(1, Math.ceil(retryAfterSeconds))
        : 60;
  }
}

export class InvalidProviderKeyError extends Error {
  readonly code = INVALID_API_KEY_CODE;
  readonly status = 400;

  constructor(providerLabel: string) {
    super(
      `Your API key was rejected by ${providerLabel}. Update or remove it in Settings and try again.`,
    );
    this.name = "InvalidProviderKeyError";
  }
}

function errorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

export function isProvidersUnavailableError(
  error: unknown,
): error is ProvidersUnavailableError {
  return errorCode(error) === PROVIDERS_BUSY_CODE;
}

export function isInvalidProviderKeyError(
  error: unknown,
): error is InvalidProviderKeyError {
  return errorCode(error) === INVALID_API_KEY_CODE;
}

export function isTypedProviderError(error: unknown): boolean {
  return errorCode(error) === PROVIDERS_BUSY_CODE || errorCode(error) === INVALID_API_KEY_CODE;
}

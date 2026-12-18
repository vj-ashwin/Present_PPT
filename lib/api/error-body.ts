/**
 * One error shape for every API route: { code, message, retryable }. `error`
 * mirrors `message` so older client code that reads it keeps working.
 */
export interface ApiErrorBody {
  code: string;
  message: string;
  error: string;
  retryable: boolean;
  [extra: string]: unknown;
}

export function defaultErrorCode(status: number): string {
  switch (status) {
    case 400:
      return "BAD_REQUEST";
    case 401:
      return "UNAUTHENTICATED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 415:
      return "UNSUPPORTED_MEDIA_TYPE";
    case 422:
      return "UNPROCESSABLE";
    case 429:
      return "RATE_LIMITED";
    default:
      return status >= 500 ? "SERVER_ERROR" : "REQUEST_FAILED";
  }
}

export function errorBody(
  status: number,
  message: string,
  options: { code?: string; retryable?: boolean } & Record<string, unknown> = {},
): ApiErrorBody {
  const { code, retryable, ...extra } = options;
  return {
    ...extra,
    code: code ?? defaultErrorCode(status),
    message,
    error: message,
    retryable: retryable ?? (status >= 500 || status === 429),
  };
}

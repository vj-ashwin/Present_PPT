import { getFirebaseAuth } from "@/lib/firebase/client";

const MAX_ERROR_MESSAGE_LENGTH = 500;

export class ApiClientError extends Error {
  readonly code?: string;
  readonly retryAfterSeconds?: number;
  readonly retryable?: boolean;

  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";

    if (body && typeof body === "object") {
      const record = body as Record<string, unknown>;
      if (typeof record.code === "string" && record.code.trim()) {
        this.code = record.code;
      }
      if (typeof record.retryable === "boolean") {
        this.retryable = record.retryable;
      }
      if (
        typeof record.retryAfterSeconds === "number" &&
        Number.isFinite(record.retryAfterSeconds) &&
        record.retryAfterSeconds > 0
      ) {
        this.retryAfterSeconds = record.retryAfterSeconds;
      }
    }
  }
}

export function isProvidersBusyError(error: unknown): error is ApiClientError {
  return error instanceof ApiClientError && error.code === "PROVIDERS_BUSY";
}

function safeMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  return trimmed.length > MAX_ERROR_MESSAGE_LENGTH
    ? `${trimmed.slice(0, MAX_ERROR_MESSAGE_LENGTH)}…`
    : trimmed;
}

async function readBody(response: Response): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return undefined;
  }

  if (!text.trim()) return undefined;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    const contentType = response.headers.get("content-type") ?? "";
    // Surface short plain-text API errors; ignore HTML crash pages so raw
    // markup never reaches the UI.
    if (
      contentType.toLowerCase().includes("text/plain") &&
      !text.trimStart().startsWith("<")
    ) {
      return { error: text };
    }
    return undefined;
  }
}

function bodyMessage(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const record = body as { message?: unknown; error?: unknown };
    const message = safeMessage(record.message) ?? safeMessage(record.error);
    if (message) return message;
  }

  if (status >= 500) {
    return "The server could not complete this request. Please try again.";
  }

  return `Request failed with status ${status}.`;
}

/**
 * Adds the current Firebase ID token to every API request. Callers never pass
 * a uid; the server derives it from the verified token.
 */
export async function apiFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const currentUser = getFirebaseAuth().currentUser;

  if (!currentUser) {
    throw new ApiClientError("You need to sign in to continue.", 401);
  }

  const token = await currentUser.getIdToken();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);

  if (init.body && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(input, { ...init, headers });

  if (!response.ok) {
    const body = await readBody(response);
    throw new ApiClientError(bodyMessage(body, response.status), response.status, body);
  }

  return response;
}

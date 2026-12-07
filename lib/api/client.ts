import { getFirebaseAuth } from "@/lib/firebase/client";

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function bodyMessage(body: unknown, status: number): string {
  if (
    body &&
    typeof body === "object" &&
    "error" in body &&
    typeof body.error === "string"
  ) {
    return body.error;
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

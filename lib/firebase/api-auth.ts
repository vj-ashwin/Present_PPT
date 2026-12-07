import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { getAdminAuth } from "./admin";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Verifies the Firebase ID token supplied by the browser and returns the
 * authenticated user's uid. Every API route uses this instead of accepting a
 * uid from the request body or query string.
 */
export async function requireUserId(request: NextRequest): Promise<string> {
  const authorization = request.headers.get("authorization") ?? "";
  const [scheme, token] = authorization.split(" ");

  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw new ApiError("Missing or invalid Authorization bearer token.", 401);
  }

  try {
    const decoded = await getAdminAuth().verifyIdToken(token);
    return decoded.uid;
  } catch (error) {
    console.error("Firebase ID token verification failed:", error);
    throw new ApiError("Your sign-in session is invalid or has expired.", 401);
  }
}

export function errorResponse(error: unknown, fallbackStatus = 500): NextResponse {
  if (error instanceof ApiError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  console.error("Unhandled API error:", error);
  return NextResponse.json(
    { error: "The server could not complete this request." },
    { status: fallbackStatus },
  );
}

import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { getAdminAuth } from "./admin";
import type { DecodedIdToken } from "firebase-admin/auth";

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
export async function requireVerifiedToken(
  request: NextRequest,
): Promise<DecodedIdToken> {
  const authorization = request.headers.get("authorization") ?? "";
  const [scheme, token] = authorization.split(" ");

  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw new ApiError("Missing or invalid Authorization bearer token.", 401);
  }

  try {
    return await getAdminAuth().verifyIdToken(token);
  } catch (error) {
    console.error("Firebase ID token verification failed:", error);
    throw new ApiError("Your sign-in session is invalid or has expired.", 401);
  }
}

export async function requireUserId(request: NextRequest): Promise<string> {
  const decoded = await requireVerifiedToken(request);
  return decoded.uid;
}

export function errorResponse(error: unknown, fallbackStatus = 500): NextResponse {
  if (error && typeof error === "object" && "code" in error && error.code === "QUOTA_EXCEEDED") {
    const quotaError = error as {
      code: "QUOTA_EXCEEDED";
      action: string;
      messageText: string;
      resetAt: string;
    };
    return NextResponse.json(
      {
        code: quotaError.code,
        error: quotaError.messageText,
        action: quotaError.action,
        resetAt: quotaError.resetAt,
      },
      { status: 429 },
    );
  }

  if (error instanceof ApiError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  console.error("Unhandled API error:", error);
  return NextResponse.json(
    { error: "The server could not complete this request." },
    { status: fallbackStatus },
  );
}

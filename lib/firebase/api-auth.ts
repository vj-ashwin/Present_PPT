import { errorBody } from "@/lib/api/error-body";
import { isUserBlockedError } from "@/lib/admin/access";
import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { getAdminAuth } from "./admin";
import type { DecodedIdToken } from "firebase-admin/auth";
import {
  isInvalidProviderKeyError,
  isProvidersUnavailableError,
} from "@/lib/generation/errors";
import {
  FREE_LIMIT_ZERO_CODE,
  FREE_LIMIT_ZERO_MESSAGE,
} from "@/config/limit-copy";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function safeLogValue(value: unknown): string | number | null {
  if (typeof value === "string") return value.slice(0, 120);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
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
    const code =
      error && typeof error === "object" && "code" in error
        ? safeLogValue((error as { code?: unknown }).code)
        : null;
    console.warn(
      JSON.stringify({
        event: "auth_token_verification_failed",
        errorCode: code,
      }),
    );
    throw new ApiError("Your sign-in session is invalid or has expired.", 401);
  }
}

export async function requireUserId(request: NextRequest): Promise<string> {
  const decoded = await requireVerifiedToken(request);
  return decoded.uid;
}

export function errorResponse(error: unknown, fallbackStatus = 500): NextResponse {
  if (isProvidersUnavailableError(error)) {
    return NextResponse.json(
      errorBody(503, error.message, {
        code: error.code,
        retryable: true,
        retryAfterSeconds:
          typeof error.retryAfterSeconds === "number" &&
          Number.isFinite(error.retryAfterSeconds)
            ? Math.max(1, Math.ceil(error.retryAfterSeconds))
            : 60,
      }),
      { status: 503 },
    );
  }

  if (isInvalidProviderKeyError(error)) {
    return NextResponse.json(
      errorBody(400, error.message, { code: error.code, retryable: false }),
      { status: 400 },
    );
  }

  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === FREE_LIMIT_ZERO_CODE
  ) {
    const zeroLimitError = error as {
      code: "FREE_LIMIT_ZERO";
      action?: string;
      message?: string;
    };
    return NextResponse.json(
      errorBody(
        403,
        typeof zeroLimitError.message === "string" &&
          zeroLimitError.message.trim()
          ? zeroLimitError.message
          : FREE_LIMIT_ZERO_MESSAGE,
        {
          code: FREE_LIMIT_ZERO_CODE,
          retryable: false,
          ...(typeof zeroLimitError.action === "string"
            ? { action: zeroLimitError.action }
            : {}),
        },
      ),
      { status: 403 },
    );
  }

  if (error && typeof error === "object" && "code" in error && error.code === "QUOTA_EXCEEDED") {
    const quotaError = error as {
      code: "QUOTA_EXCEEDED";
      action: string;
      messageText: string;
      resetAt: string;
    };
    return NextResponse.json(
      errorBody(429, quotaError.messageText, {
        code: quotaError.code,
        retryable: false,
        action: quotaError.action,
        resetAt: quotaError.resetAt,
      }),
      { status: 429 },
    );
  }

  if (isUserBlockedError(error)) {
    return NextResponse.json(
      errorBody(403, error.message, {
        code: error.code,
        retryable: false,
        ...(error.until ? { until: error.until } : {}),
      }),
      { status: 403 },
    );
  }

  if (error instanceof ApiError) {
    return NextResponse.json(errorBody(error.status, error.message), {
      status: error.status,
    });
  }

  // Provider failures already log one structured line per attempt. Unexpected
  // errors log one line here without stack dumps or request content.
  const errorName =
    error instanceof Error ? error.name.slice(0, 80) : typeof error;
  const errorMessage: string =
    error instanceof Error
      ? error.message.slice(0, 240)
      : String(safeLogValue(error) ?? "unknown");
  console.error(
    JSON.stringify({
      event: "api_unhandled_error",
      errorName,
      message: sanitizeLogMessage(errorMessage),
    }),
  );
  return NextResponse.json(
    errorBody(fallbackStatus, "The server could not complete this request."),
    { status: fallbackStatus },
  );
}

function sanitizeLogMessage(message: string): string {
  // Never log secrets that might appear in transport error strings.
  return message
    .replace(/AIza[\w-]+/g, "[redacted]")
    .replace(/\bAQ\.[A-Za-z0-9._-]{10,}/g, "[redacted]")
    .replace(/nvapi-[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]");
}

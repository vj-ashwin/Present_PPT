import { NextResponse, type NextRequest } from "next/server";
import {
  ApiError,
  errorResponse,
  requireVerifiedToken,
} from "@/lib/firebase/api-auth";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { testByokKey } from "@/lib/auth/key-test";

export async function POST(request: NextRequest) {
  try {
    const token = await requireVerifiedToken(request);
    enforceRateLimit("testKey", token.uid);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const provider = payload.provider;
    const apiKey = typeof payload.apiKey === "string" ? payload.apiKey.trim() : "";

    if (provider !== "gemini" && provider !== "nvidia") {
      throw new ApiError("provider must be 'gemini' or 'nvidia'.", 400);
    }
    if (!apiKey) {
      throw new ApiError("apiKey is required.", 400);
    }

    const valid = await testByokKey(provider, apiKey);
    return NextResponse.json({ valid, provider });
  } catch (error) {
    return errorResponse(error);
  }
}

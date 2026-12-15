import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  ApiError,
  errorResponse,
  requireVerifiedToken,
} from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";

const ThemePreferenceSchema = z.enum(["light", "dark", "system"]);
const UpdatePreferenceSchema = z.object({
  theme: ThemePreferenceSchema,
}).strict();

function userRef(uid: string) {
  return getAdminDb().collection("users").doc(uid);
}

export async function GET(request: NextRequest) {
  try {
    const token = await requireVerifiedToken(request);
    const snapshot = await userRef(token.uid).get();
    const data = snapshot.data();
    const preferences = data?.preferences;
    const parsed =
      preferences && typeof preferences === "object"
        ? ThemePreferenceSchema.safeParse(
            (preferences as Record<string, unknown>).theme,
          )
        : null;

    return NextResponse.json(
      { theme: parsed?.success ? parsed.data : null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const token = await requireVerifiedToken(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const parsed = UpdatePreferenceSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError("theme must be 'light', 'dark', or 'system'.", 400);
    }

    await userRef(token.uid).set(
      { preferences: { theme: parsed.data.theme } },
      { merge: true },
    );

    return NextResponse.json({ theme: parsed.data.theme });
  } catch (error) {
    return errorResponse(error);
  }
}

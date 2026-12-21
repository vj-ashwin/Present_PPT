import { NextResponse, type NextRequest } from "next/server";
import { verifiedAdminFromToken } from "@/lib/auth/quota";
import { errorResponse, requireVerifiedToken } from "@/lib/firebase/api-auth";

/** Lets the navbar decide whether to show the Admin link. Never 404s. */
export async function GET(request: NextRequest) {
  try {
    const token = await requireVerifiedToken(request);
    return NextResponse.json(
      { admin: verifiedAdminFromToken(token) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
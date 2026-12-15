import { NextResponse, type NextRequest } from "next/server";
import {
  errorResponse,
  requireVerifiedToken,
} from "@/lib/firebase/api-auth";
import { getQuotaStatus } from "@/lib/auth/quota";

export async function GET(request: NextRequest) {
  try {
    const token = await requireVerifiedToken(request);
    const quota = await getQuotaStatus(token.uid, token);

    return NextResponse.json(
      {
        profile: {
          uid: token.uid,
          name: token.name ?? null,
          email: token.email ?? null,
          emailVerified: token.email_verified === true,
        },
        quota,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

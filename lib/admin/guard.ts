import "server-only";

import type { DecodedIdToken } from "firebase-admin/auth";
import type { NextRequest } from "next/server";
import { ApiError, requireVerifiedToken } from "@/lib/firebase/api-auth";
import { verifiedAdminFromToken } from "@/lib/auth/quota";

/**
 * Every /api/admin/* route starts here. A missing or invalid session stays a
 * 401; a signed-in non-admin gets 404 so the panel's existence is not
 * advertised.
 */
export async function requireAdmin(request: NextRequest): Promise<DecodedIdToken> {
  const token = await requireVerifiedToken(request, { checkRevoked: true });
  if (!verifiedAdminFromToken(token)) {
    throw new ApiError("Not found.", 404);
  }
  return token;
}

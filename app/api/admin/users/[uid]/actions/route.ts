import { NextResponse, type NextRequest } from "next/server";
import { performUserAction } from "@/lib/admin/actions";
import { requireAdmin } from "@/lib/admin/guard";
import { userActionSchema } from "@/lib/admin/schemas";
import { ApiError, errorResponse } from "@/lib/firebase/api-auth";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ uid: string }> },
) {
  try {
    const admin = await requireAdmin(request);
    const { uid } = await context.params;
    const parsed = userActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid request.", 400);
    }
    const result = await performUserAction(admin, uid, parsed.data);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
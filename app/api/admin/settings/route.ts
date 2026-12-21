import { NextResponse, type NextRequest } from "next/server";
import { performGlobalAction } from "@/lib/admin/actions";
import { requireAdmin } from "@/lib/admin/guard";
import { globalActionSchema } from "@/lib/admin/schemas";
import { ApiError, errorResponse } from "@/lib/firebase/api-auth";

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    const parsed = globalActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid request.", 400);
    }
    const result = await performGlobalAction(admin, parsed.data);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
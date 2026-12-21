import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin/guard";
import { errorResponse } from "@/lib/firebase/api-auth";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };
import { getUserDetail } from "@/lib/admin/queries";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ uid: string }> },
) {
  try {
    await requireAdmin(request);
    const { uid } = await context.params;
    return NextResponse.json(await getUserDetail(uid), NO_STORE);
  } catch (error) {
    return errorResponse(error);
  }
}
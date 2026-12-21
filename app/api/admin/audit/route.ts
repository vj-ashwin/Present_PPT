import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin/guard";
import { errorResponse } from "@/lib/firebase/api-auth";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };
import { listAudit } from "@/lib/admin/queries";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const cursor = Number(request.nextUrl.searchParams.get("cursor"));
    return NextResponse.json(
      await listAudit(Number.isFinite(cursor) && cursor > 0 ? cursor : undefined),
      NO_STORE,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin/guard";
import { errorResponse } from "@/lib/firebase/api-auth";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };
import { listUsers } from "@/lib/admin/queries";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const params = request.nextUrl.searchParams;
    return NextResponse.json(
      await listUsers({
        pageToken: params.get("pageToken") ?? undefined,
        query: params.get("q") ?? undefined,
      }),
      NO_STORE,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
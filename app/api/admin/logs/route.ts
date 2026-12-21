import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin/guard";
import { errorResponse } from "@/lib/firebase/api-auth";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };
import { listLogs } from "@/lib/admin/queries";

function numberParam(value: string | null): number | undefined {
  const parsed = Number(value);
  return value && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    const params = request.nextUrl.searchParams;
    return NextResponse.json(
      await listLogs({
        uid: params.get("uid") || undefined,
        event: params.get("event") || undefined,
        outcome: params.get("outcome") || undefined,
        fromMs: numberParam(params.get("from")),
        cursor: numberParam(params.get("cursor")),
      }),
      NO_STORE,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
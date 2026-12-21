import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin/guard";
import { errorResponse } from "@/lib/firebase/api-auth";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };
import { getOverview } from "@/lib/admin/queries";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    return NextResponse.json(await getOverview(), NO_STORE);
  } catch (error) {
    return errorResponse(error);
  }
}
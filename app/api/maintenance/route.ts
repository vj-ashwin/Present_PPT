import { NextResponse } from "next/server";
import { getAdminSettings } from "@/lib/admin/settings";

/** Public on purpose: the banner also shows on the sign-in page. Message only. */
export async function GET() {
  const settings = await getAdminSettings();
  return NextResponse.json(
    { message: settings.maintenanceMessage },
    { headers: { "Cache-Control": "no-store" } },
  );
}
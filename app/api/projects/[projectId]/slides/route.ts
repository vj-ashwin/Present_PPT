import type { NextRequest } from "next/server";
import { type RouteContext, withDisplayUrls } from "./deck-responses";
import { getHandler } from "./read-deck";
import { putHandler } from "./edit-deck";
import { postHandler } from "./generate-deck";

// Batched generation makes up to four sequential provider calls. Hobby-plan
// deployments may clamp this, but the route should not cut off a valid run.
export const maxDuration = 300;

export async function GET(request: NextRequest, context: RouteContext) {
  const { projectId } = await context.params;
  return withDisplayUrls(await getHandler(request, context), projectId);
}

export async function PUT(request: NextRequest, context: RouteContext) {
  const { projectId } = await context.params;
  return withDisplayUrls(await putHandler(request, context), projectId);
}

export async function POST(request: NextRequest, context: RouteContext) {
  return postHandler(request, context);
}

import type { QuotaSnapshot } from "@/lib/limits/quota-display";
import type { AdDecisionInput } from "./should-show-ads";

export type Viewer = Pick<AdDecisionInput, "isAdmin">;

/** Only admins are exempt from ads; users with their own API key see them. */
export function toViewer(body: { quota: Pick<QuotaSnapshot, "role"> }): Viewer {
  return { isAdmin: body.quota.role === "Admin" };
}

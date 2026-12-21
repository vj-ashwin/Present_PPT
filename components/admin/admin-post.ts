import { apiFetch } from "@/lib/api/client";

export interface AdminActionResult {
  ok: true;
  message: string;
  done?: boolean;
  nextCursor?: number | null;
}

export async function postAdmin(
  path: string,
  body: Record<string, unknown>,
): Promise<AdminActionResult> {
  const response = await apiFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await response.json()) as AdminActionResult;
}

/** Empty input means "no value"; anything else must be a whole number. */
export function parseCount(value: string): number | null | "invalid" {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (!/^\d{1,7}$/.test(trimmed)) return "invalid";
  return Number(trimmed);
}
export function getRequestId(request: {
  headers: { get(name: string): string | null };
}): string {
  const header = request.headers.get("x-request-id")?.trim();
  if (header && header.length <= 128) return header;
  return globalThis.crypto.randomUUID();
}

/**
 * Firestore rejects documents containing `undefined`. Optional schema fields are
 * often cleared by spreading an object with `undefined`, so strip those keys
 * recursively before writing. Firestore Timestamp instances are preserved.
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }

  if (value && typeof value === "object") {
    const maybeTimestamp = value as { toDate?: unknown };
    if (typeof maybeTimestamp.toDate === "function") {
      return value;
    }

    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) continue;
      result[key] = stripUndefined(entry);
    }
    return result as T;
  }

  return value;
}

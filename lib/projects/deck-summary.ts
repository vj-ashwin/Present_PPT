/**
 * History summaries store `slideCount`, while the active deck and older
 * versions store the full `slides` array. Prefer the array (authoritative),
 * then fall back to the stored count so the History pane never reports a
 * deck with slides as "0 slides".
 */
export function readDeckSlideCount(
  record: Record<string, unknown> | null | undefined,
): number {
  if (!record) return 0;

  if (Array.isArray(record.slides)) {
    return record.slides.length;
  }

  if (typeof record.slideCount === "number" && Number.isFinite(record.slideCount)) {
    return Math.max(0, Math.floor(record.slideCount));
  }

  return 0;
}

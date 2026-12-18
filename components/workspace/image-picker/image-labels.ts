export function fileLabel(title: string): string {
  const label = title.replace(/^File:/i, "").trim();
  // Stock providers use a comma-separated tag dump as the title. Keep the
  // first few tags so the image card stays readable.
  const tags = label.split(",").map((tag) => tag.trim()).filter(Boolean);
  if (tags.length >= 5) return `${tags.slice(0, 3).join(", ")}…`;
  return label || "Image";
}

export function hostFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "external source";
  }
}

export function titleFromUrl(url: string): string {
  try {
    const path = new URL(url).pathname;
    const last = path.split("/").filter(Boolean).pop() ?? "Pasted image";
    const decoded = decodeURIComponent(last).replace(/[?#].*$/, "");
    return decoded || "Pasted image";
  } catch {
    return "Pasted image";
  }
}

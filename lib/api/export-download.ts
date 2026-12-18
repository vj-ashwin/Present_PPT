// Share of the export bar given to each step: diagrams, server build, download.
export const EXPORT_SERVER_START = 30;
export const EXPORT_DOWNLOAD_START = 90;

/**
 * Reads an export response body exactly once. Callers must check `response.ok`
 * (and read the error body) before calling this; a body can be consumed only
 * a single time.
 */
export async function readExportBlob(
  response: Response,
  onProgress: (percent: number, remainingSeconds: number | null) => void,
): Promise<Blob> {
  const total = Number(response.headers.get("Content-Length") ?? 0);
  // Only touch the stream when progress can be reported. Locking it with
  // getReader() and then calling blob() throws "body stream is locked".
  if (!total || !response.body) return response.blob();
  const reader = response.body.getReader();

  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  const startedAt = Date.now();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value as Uint8Array<ArrayBuffer>);
    received += value.byteLength;
    const fraction = Math.min(1, received / total);
    const elapsed = (Date.now() - startedAt) / 1000;
    onProgress(
      Math.round(EXPORT_DOWNLOAD_START + (100 - EXPORT_DOWNLOAD_START) * fraction),
      fraction > 0 ? Math.ceil((elapsed / fraction) * (1 - fraction)) : null,
    );
  }
  return new Blob(chunks, {
    type: response.headers.get("Content-Type") ?? "application/octet-stream",
  });
}


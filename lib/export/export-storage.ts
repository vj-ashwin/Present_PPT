import "server-only";

import {
  createDownloadUrl,
  isSupabaseConfigured,
  removePrefix,
  uploadObject,
} from "@/lib/storage/supabase";

/** Vercel rejects function responses above about 4.5 MB. */
export const MAX_DIRECT_EXPORT_BYTES = 4 * 1024 * 1024;
const PPTX_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export function exportPrefix(projectId: string): string {
  return `exports/${projectId}/`;
}

export function isExportArchiveEnabled(): boolean {
  return (
    process.env.SUPABASE_ARCHIVE_EXPORTS === "true" && isSupabaseConfigured()
  );
}

/**
 * Stores an exported deck privately. Unless exports are archived, earlier files
 * of the project are removed first, so only the latest one takes up space.
 */
export async function storeExport(
  projectId: string,
  file: Buffer,
): Promise<string> {
  if (!isExportArchiveEnabled()) {
    await removePrefix(exportPrefix(projectId)).catch(() => undefined);
  }
  const path = `${exportPrefix(projectId)}${Date.now()}.pptx`;
  await uploadObject(path, file, PPTX_TYPE);
  return path;
}

export async function exportDownloadUrl(
  path: string,
  filename: string,
): Promise<string> {
  return createDownloadUrl(path, filename);
}

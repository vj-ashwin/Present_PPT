import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase Storage for slide images and exported decks. The secret key lives
 * only in server env (never NEXT_PUBLIC_) and bypasses RLS, so every upload,
 * read and delete goes through our own authenticated API routes.
 */
const DEFAULT_BUCKET = "present-ppt-assets";
const SIGNED_URL_TTL_SECONDS = 6 * 60 * 60;
const DOWNLOAD_URL_TTL_SECONDS = 10 * 60;
const LIST_PAGE_SIZE = 1000;

let client: SupabaseClient | null = null;

export function supabaseBucketName(): string {
  return process.env.SUPABASE_STORAGE_BUCKET || DEFAULT_BUCKET;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY),
  );
}

function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Supabase Storage is not configured. Set SUPABASE_URL and SUPABASE_SECRET_KEY.",
    );
  }
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

function bucket() {
  return getSupabase().storage.from(supabaseBucketName());
}

export async function uploadObject(
  path: string,
  data: Buffer,
  contentType: string,
): Promise<void> {
  const { error } = await bucket().upload(path, data, {
    contentType,
    upsert: true,
    cacheControl: "3600",
  });
  if (error) throw new Error(`Supabase upload failed: ${error.message}`);
}

export async function downloadObject(path: string): Promise<Buffer> {
  const { data, error } = await bucket().download(path);
  if (error || !data) {
    throw new Error(`Supabase download failed: ${error?.message ?? "no data"}`);
  }
  return Buffer.from(await data.arrayBuffer());
}

/** Removing a missing object is not an error. */
export async function removeObjects(paths: string[]): Promise<void> {
  for (let start = 0; start < paths.length; start += LIST_PAGE_SIZE) {
    const { error } = await bucket().remove(
      paths.slice(start, start + LIST_PAGE_SIZE),
    );
    if (error) throw new Error(`Supabase remove failed: ${error.message}`);
  }
}

async function listFiles(prefix: string): Promise<string[]> {
  const folder = prefix.replace(/\/+$/, "");
  const found: string[] = [];
  for (let offset = 0; ; offset += LIST_PAGE_SIZE) {
    const { data, error } = await bucket().list(folder, {
      limit: LIST_PAGE_SIZE,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw new Error(`Supabase list failed: ${error.message}`);
    for (const entry of data ?? []) {
      const child = `${folder}/${entry.name}`;
      // Folders have no id; files do.
      if (entry.id) found.push(child);
      else found.push(...(await listFiles(child)));
    }
    if ((data ?? []).length < LIST_PAGE_SIZE) break;
  }
  return found;
}

export async function removePrefix(prefix: string): Promise<void> {
  await removeObjects(await listFiles(prefix));
}

/** A short-lived link that downloads the file under the given name. */
export async function createDownloadUrl(
  path: string,
  filename: string,
): Promise<string> {
  const { data, error } = await bucket().createSignedUrl(
    path,
    DOWNLOAD_URL_TTL_SECONDS,
    { download: filename },
  );
  if (error || !data) {
    throw new Error(`Supabase signing failed: ${error?.message ?? "no data"}`);
  }
  return data.signedUrl;
}

export async function createSignedUrls(
  paths: string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (paths.length === 0) return result;
  const { data, error } = await bucket().createSignedUrls(
    paths,
    SIGNED_URL_TTL_SECONDS,
  );
  if (error) throw new Error(`Supabase signing failed: ${error.message}`);
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) result.set(item.path, item.signedUrl);
  }
  return result;
}

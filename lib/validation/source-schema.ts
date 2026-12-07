import { z } from "zod";

// --- YouTube URL Schema ---
// Requirements:
// - http: or https: only
// - Hostname: youtube.com, www.youtube.com, m.youtube.com, or youtu.be
// - Validate 11-character video ID
// - Reject channels/playlists/non-YouTube URLs with a clear error message

const youtubeHostnames = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
]);

function isValidYouTubeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    // Scheme must be http: or https:
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    // Hostname must be one of the allowed YouTube hostnames
    if (!youtubeHostnames.has(parsed.hostname)) {
      return false;
    }
    // Validate video ID based on hostname
    const pathname = parsed.pathname.toLowerCase();
    if (parsed.hostname === "youtu.be") {
      // youtu.be/11-character-id or youtu.be/?v=11-character-id
      const id = pathname.slice(1); // remove leading /
      return id.length === 11 && /^[a-zA-Z0-9_-]+$/.test(id);
    }
    if (
      parsed.hostname === "youtube.com" ||
      parsed.hostname === "www.youtube.com" ||
      parsed.hostname === "m.youtube.com"
    ) {
      // youtube.com/watch?v=11-character-id
      // youtube.com/shorts/11-character-id
      const searchParams = parsed.searchParams;
      if (searchParams.has("v")) {
        const v = searchParams.get("v");
        return v != null && v.length === 11 && /^[a-zA-Z0-9_-]+$/.test(v);
      }
      if (pathname.startsWith("/shorts/")) {
        const id = pathname.slice("/shorts/".length);
        return id.length === 11 && /^[a-zA-Z0-9_-]+$/.test(id);
      }
      // Check for playlist/channel URLs (reject these)
      if (pathname.startsWith("/playlist") || pathname.startsWith("/channel")) {
        return false;
      }
      // Default: reject if no valid ID found
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const youtubeUrlSchema = z
  .string()
  .url()
  .refine(isValidYouTubeUrl, {
    message:
      "Invalid YouTube URL. Must be a video URL from youtube.com, www.youtube.com, m.youtube.com, or youtu.be with a valid 11-character video ID. Channels and playlists are not supported.",
  });

// --- Article URL Schema ---
// Requirements:
// - http: or https: only (reject file:, javascript:, data:)
// - Block localhost / private IP ranges against SSRF
// - Reject YouTube domains with message to use YouTube input instead

const privateIpPrefixes = [
  "127.",
  "10.",
  "192.168.",
  "169.254.",
  "172.16",
  "172.17",
  "172.18",
  "172.19",
  "172.20",
  "172.21",
  "172.22",
  "172.23",
  "172.24",
  "172.25",
  "172.26",
  "172.27",
  "172.28",
  "172.29",
  "172.30",
  "172.31",
];

function isPrivateIpHostname(hostname: string): boolean {
  return privateIpPrefixes.some((prefix) => hostname.startsWith(prefix));
}

export const articleUrlSchema = z
  .string()
  .url()
  .refine(
    (url) => {
      try {
        const parsed = new URL(url);
        // Scheme must be http: or https:
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return false;
        }
        // Block localhost / private IPs (SSRF protection)
        if (isPrivateIpHostname(parsed.hostname)) {
          return false;
        }
        // Reject YouTube domains - tell user to use YouTube input instead
        const youtubeHostnames = new Set([
          "youtube.com",
          "www.youtube.com",
          "m.youtube.com",
          "youtu.be",
        ]);
        if (youtubeHostnames.has(parsed.hostname)) {
          return false;
        }
        return true;
      } catch {
        return false;
      }
    },
    {
      message:
        "Article URLs cannot be localhost/private IPs, YouTube domains, or non-http(s) schemes. Use the YouTube input for video links.",
    }
  );

// Type exports for use in adapters
export type YouTubeUrl = z.infer<typeof youtubeUrlSchema>;
export type ArticleUrl = z.infer<typeof articleUrlSchema>;
// Input type union for the adapter registry
export type SourceInput =
  | { type: "pdf"; file: File }
  | { type: "docx"; file: File }
  | { type: "pptx"; file: File }
  | { type: "youtube"; url: YouTubeUrl }
  | { type: "article"; url: ArticleUrl };
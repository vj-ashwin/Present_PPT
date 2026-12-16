import "server-only";

import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_NVIDIA_MODEL,
  getNvidiaBaseUrl,
} from "@/lib/generation/models";

// Verification always uses the verified live defaults rather than legacy
// GEMINI_MODEL/NVIDIA_MODEL env overrides that may point at retired models.
export async function testByokKey(
  provider: "gemini" | "nvidia",
  apiKey: string,
): Promise<boolean> {
  if (provider === "gemini") {
    if (!/^AIza[\w-]+/.test(apiKey)) return false;
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(DEFAULT_GEMINI_MODEL)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: "Reply OK." }] }],
            generationConfig: { maxOutputTokens: 16, temperature: 0 },
          }),
          signal: AbortSignal.timeout(20_000),
        },
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  if (!/^nvapi-[A-Za-z0-9_-]+/.test(apiKey)) return false;
  try {
    const response = await fetch(`${getNvidiaBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: DEFAULT_NVIDIA_MODEL,
        messages: [{ role: "user", content: "Reply OK." }],
        max_tokens: 16,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

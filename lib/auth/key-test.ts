import "server-only";

export async function testByokKey(
  provider: "gemini" | "nvidia",
  apiKey: string,
): Promise<boolean> {
  if (provider === "gemini") {
    if (!/^AIza[\w-]+/.test(apiKey)) return false;
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: "Reply OK." }] }],
          generationConfig: { maxOutputTokens: 1, temperature: 0 },
        }),
      },
    );
    return response.ok;
  }

  if (!/^nvapi-[A-Za-z0-9_-]+/.test(apiKey)) return false;
  const response = await fetch(
    "https://integrate.api.nvidia.com/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "nvidia/nemotron-3.5-bolt-e4b",
        messages: [{ role: "user", content: "Reply OK." }],
        max_tokens: 1,
        temperature: 0,
      }),
    },
  );
  return response.ok;
}

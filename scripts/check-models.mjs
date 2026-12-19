// Probes every model in the configured generation chain with a tiny prompt and
// prints OK/FAIL per model. Run with `npm run check:models`.
// Never prints API keys or response bodies.
import {
  getGenerationModels,
  getNvidiaBaseUrl,
} from "../lib/generation/models.ts";

const REQUEST_TIMEOUT_MS = 15_000;

function readKey(name) {
  const value = process.env[name]?.trim();
  return value ? value.replace(/^["']|["']$/g, "") : undefined;
}

async function probeGemini(apiKey, model) {
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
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
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      await response.text().catch(() => "");
      return { ok: false, detail: `HTTP ${response.status}` };
    }
    await response.text().catch(() => "");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      detail:
        error instanceof Error && error.name === "TimeoutError"
          ? "timeout"
          : "network error",
    };
  }
}

async function probeNvidia(apiKey, model, baseUrl) {
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Reply OK." }],
        max_tokens: 16,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.text().catch(() => "");
      return { ok: false, detail: `HTTP ${response.status}` };
    }
    await response.text().catch(() => "");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      detail:
        error instanceof Error && error.name === "TimeoutError"
          ? "timeout"
          : "network error",
    };
  }
}

async function main() {
  let models;
  try {
    models = getGenerationModels();
  } catch (error) {
    console.log(
      `FAIL config (${error instanceof Error ? error.message : "invalid GENERATION_MODELS"})`,
    );
    process.exitCode = 1;
    return;
  }

  const nvidiaBaseUrl = getNvidiaBaseUrl();
  let failed = false;

  // Same env names as lib/generation/key-tiers.ts. A tier with no keys is
  // reported as skipped, not failed, because T2/T3 are optional.
  const tiers = [
    { tier: "T1", gemini: "GEMINI_API_KEY", nvidia: "NVIDIA_API_KEY" },
    { tier: "T2", gemini: "User_Gemini_Api_Key", nvidia: "NVIDIA_User_API_KEY" },
    { tier: "T3", gemini: "Admin_Gemini_Api_Key", nvidia: "NVIDIA_Admin_API_KEY" },
  ];

  for (const { tier, gemini, nvidia } of tiers) {
    const geminiKey = readKey(gemini);
    const nvidiaKey = readKey(nvidia);
    if (!geminiKey && !nvidiaKey) {
      console.log(`SKIP ${tier} (no keys configured)`);
      continue;
    }

    for (const entry of models) {
      const key = entry.provider === "gemini" ? geminiKey : nvidiaKey;
      if (!key) {
        console.log(`SKIP ${tier} ${entry.provider} ${entry.model} (no key)`);
        continue;
      }
      const result =
        entry.provider === "gemini"
          ? await probeGemini(key, entry.model)
          : await probeNvidia(key, entry.model, nvidiaBaseUrl);

      const suffix = result.ok ? "" : ` (${result.detail})`;
      console.log(
        `${result.ok ? "OK" : "FAIL"} ${tier} ${entry.provider} ${entry.model}${suffix}`,
      );
      if (!result.ok) failed = true;
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.log(
    `FAIL config (${error instanceof Error ? error.message : "unknown error"})`,
  );
  process.exitCode = 1;
});

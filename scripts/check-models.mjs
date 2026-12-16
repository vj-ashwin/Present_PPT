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

  const geminiKey = readKey("GEMINI_API_KEY");
  const nvidiaKey = readKey("NVIDIA_API_KEY");
  const nvidiaBaseUrl = getNvidiaBaseUrl();
  let failed = false;

  for (const entry of models) {
    let result;
    if (entry.provider === "gemini") {
      result = geminiKey
        ? await probeGemini(geminiKey, entry.model)
        : { ok: false, detail: "missing GEMINI_API_KEY" };
    } else {
      result = nvidiaKey
        ? await probeNvidia(nvidiaKey, entry.model, nvidiaBaseUrl)
        : { ok: false, detail: "missing NVIDIA_API_KEY" };
    }

    const suffix = result.ok ? "" : ` (${result.detail})`;
    console.log(
      `${result.ok ? "OK" : "FAIL"} ${entry.provider} ${entry.model}${suffix}`,
    );
    if (!result.ok) failed = true;
  }

  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.log(
    `FAIL config (${error instanceof Error ? error.message : "unknown error"})`,
  );
  process.exitCode = 1;
});

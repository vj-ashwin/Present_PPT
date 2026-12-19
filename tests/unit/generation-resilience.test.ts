import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
  loadByokKeys: vi.fn(),
  constructorConfigs: [] as Array<{ apiKey?: string }>,
}));

vi.mock("server-only", () => ({}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    readonly models = {
      generateContent: (...args: unknown[]) => mocks.generateContent(...args),
    };

    constructor(config: { apiKey?: string }) {
      mocks.constructorConfigs.push(config);
    }
  },
}));

vi.mock("@/lib/generation/key-tiers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/generation/key-tiers")>()),
  isVerifiedAdminUid: async () => false,
  cooldownSeconds: async () => 0,
  markTierUnavailable: async () => undefined,
}));

vi.mock("@/lib/auth/byok", () => ({
  loadByokKeys: mocks.loadByokKeys,
  hasByokKey: vi.fn(async () => false),
}));

import {
  InvalidProviderKeyError,
  PROVIDERS_BUSY_CODE,
  PROVIDERS_BUSY_MESSAGE,
  ProvidersUnavailableError,
  classifyProviderError,
  generateWithFallback,
  getGenerationModels,
} from "@/lib/generation/provider";
import {
  GENERATION_BUDGET_CAPS_MS,
  createGenerationDeadline,
} from "@/lib/generation/deadline";

function statusError(status: number, message: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function nvidiaJsonResponse(body: unknown, status: number, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("generation provider resilience", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.constructorConfigs.length = 0;
    mocks.loadByokKeys.mockResolvedValue({});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv(
      "GENERATION_MODELS",
      JSON.stringify([{ provider: "gemini", model: "gemini-test" }]),
    );
    vi.stubEnv("GEMINI_API_KEY", "server-gemini-key");
    vi.stubEnv("NVIDIA_API_KEY", "server-nvidia-key");
    vi.stubEnv("NVIDIA_BASE_URL", "https://nvidia.test/v1");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    warnSpy.mockRestore();
  });

  it("classifies errors in one shared helper", () => {
    expect(classifyProviderError(statusError(429, "Too many requests"), "gemini")).toMatchObject({
      kind: "retryable",
      status: 429,
    });
    expect(classifyProviderError(statusError(500, "Server error"), "gemini")).toMatchObject({
      kind: "retryable",
      status: 500,
    });
    expect(classifyProviderError(statusError(502, "Bad gateway"), "nvidia").kind).toBe("retryable");
    expect(classifyProviderError(statusError(503, "High demand"), "gemini").kind).toBe("retryable");
    expect(classifyProviderError(statusError(504, "Gateway timeout"), "gemini").kind).toBe("retryable");
    expect(classifyProviderError(statusError(404, "Model not found"), "gemini").kind).toBe(
      "model-missing",
    );
    expect(classifyProviderError(statusError(400, "Invalid argument"), "gemini").kind).toBe("fatal");
    expect(
      classifyProviderError(
        statusError(400, "API key not valid. Please pass a valid API key."),
        "gemini",
      ).kind,
    ).toBe("invalid-key");
    expect(classifyProviderError(statusError(401, "Unauthorized"), "gemini").kind).toBe(
      "invalid-key",
    );
    expect(classifyProviderError(statusError(403, "Forbidden"), "nvidia").kind).toBe("invalid-key");
    expect(
      classifyProviderError(
        statusError(400, "Function is DEGRADED and cannot be invoked"),
        "nvidia",
      ).kind,
    ).toBe("retryable");
    expect(
      classifyProviderError(
        statusError(400, "Function is DEGRADED and cannot be invoked"),
        "gemini",
      ).kind,
    ).toBe("fatal");
    expect(
      classifyProviderError(
        Object.assign(new Error("Request timed out"), { name: "TimeoutError" }),
        "gemini",
      ).kind,
    ).toBe("retryable");
  });

  it("extracts Retry-After from provider errors", () => {
    const classified = classifyProviderError(
      Object.assign(new Error("Too many requests"), {
        status: 429,
        headers: new Headers({ "retry-after": "17" }),
      }),
      "gemini",
    );

    expect(classified).toMatchObject({ kind: "retryable", retryAfterSeconds: 17 });
  });

  it("retries a 503 and succeeds on the next attempt with structured logging", async () => {
    mocks.generateContent
      .mockRejectedValueOnce(statusError(503, "The model is overloaded."))
      .mockResolvedValueOnce({ text: "Recovered response" });

    const result = await generateWithFallback(
      { prompt: "secret prompt text" },
      { retryBaseDelayMs: 0, requestId: "req-retry-1" },
    );

    expect(result).toMatchObject({
      text: "Recovered response",
      provider: "gemini",
      model: "gemini-test",
    });
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);

    const logLines = warnSpy.mock.calls.map((call: unknown[]) =>
      String(call[0]),
    );
    expect(logLines).toHaveLength(1);
    const log = JSON.parse(logLines[0] ?? "{}") as Record<string, unknown>;
    expect(log).toMatchObject({
      event: "generation_provider_failure",
      provider: "gemini",
      model: "gemini-test",
      status: 503,
      errorCode: "HTTP_503",
      attempt: 1,
      requestId: "req-retry-1",
      kind: "retryable",
    });
    expect(logLines[0]).not.toContain("secret prompt text");
    expect(logLines[0]).not.toContain("server-gemini-key");
  });

  it("honors Retry-After before retrying", async () => {
    vi.useFakeTimers();
    mocks.generateContent
      .mockRejectedValueOnce(
        statusError(429, "Too many requests", { retryAfterSeconds: 1 }),
      )
      .mockResolvedValueOnce({ text: "Recovered" });

    const startedAt = Date.now();
    const promise = generateWithFallback(
      { prompt: "hello" },
      { retryBaseDelayMs: 0 },
    );

    await vi.advanceTimersByTimeAsync(999);
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    const result = await promise;

    expect(result.text).toBe("Recovered");
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1_000);
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  it("throws ProvidersUnavailableError when every model is overloaded", async () => {
    vi.stubEnv(
      "GENERATION_MODELS",
      JSON.stringify([
        { provider: "gemini", model: "gemini-a" },
        { provider: "gemini", model: "gemini-b" },
      ]),
    );
    mocks.generateContent.mockRejectedValue(statusError(503, "High demand"));

    const error = await generateWithFallback(
      { prompt: "hello" },
      { retryBaseDelayMs: 0, requestId: "req-busy" },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProvidersUnavailableError);
    expect(error).toMatchObject({
      code: PROVIDERS_BUSY_CODE,
      status: 503,
      message: PROVIDERS_BUSY_MESSAGE,
    });
    // Two retries per model on each of the two models.
    expect(mocks.generateContent).toHaveBeenCalledTimes(6);
  });

  it("passes through the provider Retry-After delay in ProvidersUnavailableError", async () => {
    mocks.generateContent
      .mockRejectedValueOnce(statusError(503, "High demand"))
      .mockRejectedValueOnce(statusError(503, "High demand"))
      .mockRejectedValue(
        statusError(503, "High demand", { retryAfterSeconds: 42 }),
      );

    await expect(
      generateWithFallback({ prompt: "hello" }, { retryBaseDelayMs: 0 }),
    ).rejects.toMatchObject({
      name: "ProvidersUnavailableError",
      retryAfterSeconds: 42,
    });
  });

  it("skips a 404 model and falls through to the next model", async () => {
    vi.stubEnv(
      "GENERATION_MODELS",
      JSON.stringify([
        { provider: "gemini", model: "gemini-missing" },
        { provider: "gemini", model: "gemini-live" },
      ]),
    );
    mocks.generateContent.mockImplementation(async (args: { model: string }) => {
      if (args.model === "gemini-missing") {
        throw statusError(404, "Model not found");
      }
      return { text: "Live model response" };
    });

    const result = await generateWithFallback(
      { prompt: "hello" },
      { retryBaseDelayMs: 0 },
    );

    expect(result).toMatchObject({
      text: "Live model response",
      provider: "gemini",
      model: "gemini-live",
    });
    expect(result.fallbackReason).toContain("gemini-missing");
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  it("throws ProvidersUnavailableError when every configured model name is missing", async () => {
    vi.stubEnv(
      "GENERATION_MODELS",
      JSON.stringify([{ provider: "gemini", model: "not-a-real-model" }]),
    );
    mocks.generateContent.mockRejectedValue(statusError(404, "Model not found"));

    const error = await generateWithFallback(
      { prompt: "hello" },
      { retryBaseDelayMs: 0, requestId: "req-bad-model" },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProvidersUnavailableError);
    expect(error).toMatchObject({ status: 503, retryAfterSeconds: 60 });
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });

  it("treats an NVIDIA 400 DEGRADED error as retryable and falls through to the next model", async () => {
    vi.stubEnv(
      "GENERATION_MODELS",
      JSON.stringify([
        { provider: "nvidia", model: "nvidia/degraded-model" },
        { provider: "gemini", model: "gemini-live" },
      ]),
    );
    const fetchMock = vi.fn(async () =>
      nvidiaJsonResponse(
        {
          error: {
            code: 400,
            message:
              'Function "nvidia/degraded-model" is DEGRADED and cannot be invoked at this time.',
          },
        },
        400,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    mocks.generateContent.mockResolvedValue({ text: "Gemini recovered" });

    const result = await generateWithFallback(
      { prompt: "hello" },
      { retryBaseDelayMs: 0, requestId: "req-fallback" },
    );

    expect(result).toMatchObject({
      text: "Gemini recovered",
      provider: "gemini",
      model: "gemini-live",
    });
    expect(result.fallbackReason).toContain("nvidia/degraded-model");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });

  it("does not retry a 401 response", async () => {
    mocks.generateContent.mockRejectedValue(statusError(401, "Unauthorized"));

    await expect(
      generateWithFallback({ prompt: "hello" }, { retryBaseDelayMs: 0 }),
    ).rejects.toThrow(/rejected the server API key/i);
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid own key immediately with InvalidProviderKeyError", async () => {
    mocks.loadByokKeys.mockResolvedValue({ geminiApiKey: "AIza-own-bad-key" });
    mocks.generateContent.mockRejectedValue(
      statusError(
        400,
        '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}',
      ),
    );

    const error = await generateWithFallback(
      { prompt: "hello" },
      { uid: "user-1", retryBaseDelayMs: 0 },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InvalidProviderKeyError);
    expect(error).toMatchObject({
      code: "INVALID_API_KEY",
      status: 400,
      message:
        "Your API key was rejected by Gemini. Update or remove it in Settings and try again.",
    });
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });

  it("stops retrying when the generation deadline is reached", async () => {
    mocks.generateContent.mockImplementation(
      () => new Promise(() => undefined),
    );
    const deadlineAt = Date.now() + 120;
    const startedAt = Date.now();

    await expect(
      generateWithFallback(
        { prompt: "hello" },
        { deadlineAt, retryBaseDelayMs: 0 },
      ),
    ).rejects.toBeInstanceOf(ProvidersUnavailableError);

    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeLessThan(1_500);
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });

  it("never falls back to server keys or another provider for a BYOK Gemini-only user", async () => {
    vi.stubEnv(
      "GENERATION_MODELS",
      JSON.stringify([
        { provider: "gemini", model: "gemini-test" },
        { provider: "nvidia", model: "nvidia/test" },
      ]),
    );
    mocks.loadByokKeys.mockResolvedValue({ geminiApiKey: "own-gemini-key" });
    mocks.generateContent.mockRejectedValue(statusError(503, "High demand"));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      generateWithFallback(
        { prompt: "hello" },
        { uid: "user-1", retryBaseDelayMs: 0 },
      ),
    ).rejects.toBeInstanceOf(ProvidersUnavailableError);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.generateContent).toHaveBeenCalledTimes(3);
    expect(mocks.constructorConfigs).toEqual([
      expect.objectContaining({ apiKey: "own-gemini-key" }),
    ]);
  });

  it("uses only the user's NVIDIA key and skips Gemini for a BYOK NVIDIA-only user", async () => {
    vi.stubEnv(
      "GENERATION_MODELS",
      JSON.stringify([
        { provider: "gemini", model: "gemini-test" },
        { provider: "nvidia", model: "nvidia/test" },
      ]),
    );
    mocks.loadByokKeys.mockResolvedValue({ nvidiaApiKey: "own-nvidia-key" });
    const fetchMock = vi.fn(async () =>
      nvidiaJsonResponse({ error: { message: "Service unavailable" } }, 503),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      generateWithFallback(
        { prompt: "hello" },
        { uid: "user-1", retryBaseDelayMs: 0 },
      ),
    ).rejects.toBeInstanceOf(ProvidersUnavailableError);

    expect(mocks.generateContent).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const call of fetchMock.mock.calls) {
      const init = (call as unknown as [string, RequestInit])[1];
      expect(init.headers).toMatchObject({
        Authorization: "Bearer own-nvidia-key",
      });
      expect(JSON.stringify(init.headers)).not.toContain("server-nvidia-key");
    }
  });

  it("uses verified default models when GENERATION_MODELS is unset", () => {
    vi.stubEnv("GENERATION_MODELS", "");
    vi.stubEnv("GEMINI_MODEL", "");
    vi.stubEnv("NVIDIA_MODEL", "");

    const models = getGenerationModels();
    const geminiModels = models.filter((entry) => entry.provider === "gemini");
    const nvidiaModels = models.filter((entry) => entry.provider === "nvidia");

    expect(geminiModels.length).toBeGreaterThanOrEqual(2);
    expect(nvidiaModels.length).toBeGreaterThanOrEqual(1);
    expect(nvidiaModels.length).toBeLessThanOrEqual(2);
    const ids = models.map((entry) => entry.model);
    expect(ids).not.toContain("gemini-2.5-flash-lite");
    expect(ids).not.toContain("nvidia/nemotron-3.5-bolt-e4b");
  });

  it("respects GENERATION_MODELS order and rejects malformed config", () => {
    const ordered = [
      { provider: "nvidia", model: "nvidia/first" },
      { provider: "gemini", model: "gemini/second" },
    ];
    vi.stubEnv("GENERATION_MODELS", JSON.stringify(ordered));
    expect(getGenerationModels()).toEqual(ordered);

    vi.stubEnv("GENERATION_MODELS", "not-json");
    expect(() => getGenerationModels()).toThrow(/GENERATION_MODELS/);

    vi.stubEnv(
      "GENERATION_MODELS",
      JSON.stringify([{ provider: "openai", model: "gpt" }]),
    );
    expect(() => getGenerationModels()).toThrow(/provider/);
  });

  it("ignores retired legacy model env values", () => {
    vi.stubEnv("GENERATION_MODELS", "");
    vi.stubEnv("GEMINI_MODEL", "gemini-2.5-flash-lite");
    vi.stubEnv("NVIDIA_MODEL", "nvidia/nemotron-3.5-bolt-e4b");

    const models = getGenerationModels();
    expect(models.map((entry) => entry.model)).not.toContain(
      "gemini-2.5-flash-lite",
    );
    expect(models.map((entry) => entry.model)).not.toContain(
      "nvidia/nemotron-3.5-bolt-e4b",
    );
  });

  it("keeps the generation deadline below the route maxDuration", () => {
    for (const maxDuration of [60, 120, 300]) {
      const now = 1_000_000;
      const deadlineAt = createGenerationDeadline(maxDuration, undefined, now);
      expect(deadlineAt).toBeGreaterThan(now);
      expect(deadlineAt - now).toBeLessThan(maxDuration * 1_000);
    }
  });

  it("caps the user-visible wait below the route maxDuration", () => {
    const now = 1_000_000;
    const outlineDeadline = createGenerationDeadline(120, "outline", now);
    const slidesDeadline = createGenerationDeadline(300, "slides", now);
    const intakeDeadline = createGenerationDeadline(60, "intake", now);
    const visualsDeadline = createGenerationDeadline(60, "visuals", now);

    expect(outlineDeadline - now).toBe(GENERATION_BUDGET_CAPS_MS.outline);
    expect(slidesDeadline - now).toBe(GENERATION_BUDGET_CAPS_MS.slides);
    expect(intakeDeadline - now).toBe(GENERATION_BUDGET_CAPS_MS.intake);
    expect(visualsDeadline - now).toBe(GENERATION_BUDGET_CAPS_MS.visuals);

    expect(GENERATION_BUDGET_CAPS_MS.outline).toBeLessThan(120_000);
    expect(GENERATION_BUDGET_CAPS_MS.slides).toBeLessThan(300_000);
    expect(GENERATION_BUDGET_CAPS_MS.intake).toBeLessThan(60_000);
    expect(GENERATION_BUDGET_CAPS_MS.visuals).toBeLessThan(60_000);
  });
});

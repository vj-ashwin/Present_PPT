export type GenerationProviderName = "gemini" | "nvidia";

export interface GenerationModelConfig {
  provider: GenerationProviderName;
  model: string;
}

export interface GenerationConfig {
  geminiModel: string;
  nvidiaModel: string;
  models: GenerationModelConfig[];
  nvidiaBaseUrl: string;
  hasGeminiKey: boolean;
  hasNvidiaKey: boolean;
}

const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

// Only model IDs verified live against the configured API keys belong in the
// default chain. Retired 2.5 models return 404 and the old bolt-e4b NVIDIA
// model returns 400 on this endpoint.
export const DEFAULT_GENERATION_MODELS: readonly GenerationModelConfig[] = [
  { provider: "gemini", model: "gemini-3.5-flash-lite" },
  { provider: "gemini", model: "gemini-3.1-flash-lite" },
  { provider: "nvidia", model: "nvidia/nemotron-3.5-lightning-30b-a3b" },
  { provider: "nvidia", model: "minimaxai/minimax-m3.1-flash" },
];

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  if (!value) return undefined;
  return value.replace(/^["']|["']$/g, "");
}

function isGeminiModel(model: string): boolean {
  return model.toLowerCase().includes("gemini");
}

function looksLikeNvidiaModel(model: string): boolean {
  return model.includes("/") && !isGeminiModel(model);
}

function dedupeModels(models: GenerationModelConfig[]): GenerationModelConfig[] {
  const seen = new Set<string>();
  const result: GenerationModelConfig[] = [];

  for (const entry of models) {
    const key = `${entry.provider}:${entry.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
  }

  return result;
}

function parseConfiguredModels(raw: string): GenerationModelConfig[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new Error(
      "GENERATION_MODELS must be valid JSON: an ordered array of { provider, model } entries.",
    );
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(
      "GENERATION_MODELS must be a non-empty JSON array of { provider, model } entries.",
    );
  }

  const models: GenerationModelConfig[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(
        "Each GENERATION_MODELS entry must be an object with provider and model.",
      );
    }

    const record = item as { provider?: unknown; model?: unknown };
    const provider = record.provider;
    const model =
      typeof record.model === "string" ? record.model.trim() : "";

    if (provider !== "gemini" && provider !== "nvidia") {
      throw new Error(
        'Each GENERATION_MODELS entry must use provider "gemini" or "nvidia".',
      );
    }
    if (!model) {
      throw new Error("Each GENERATION_MODELS entry must include a model ID.");
    }

    models.push({ provider, model });
  }

  return dedupeModels(models);
}

function defaultChainWithLegacyOverrides(): GenerationModelConfig[] {
  const configuredGemini = readEnv("GEMINI_MODEL");
  const configuredNvidia = readEnv("NVIDIA_MODEL");
  // Ignore legacy env values that point at models verified dead on the live
  // endpoints; they would otherwise fail the whole request with a fatal 400/404
  // before the healthy defaults in the chain get a chance.
  const retired = (model: string | undefined): boolean =>
    Boolean(
      model &&
        (model === "gemini-2.5-flash-lite" ||
          model === "gemini-2.5-flash" ||
          model === "gemini-2.5-pro" ||
          model === "nvidia/nemotron-3.5-bolt-e4b"),
    );
  const nvidiaFromGemini =
    configuredGemini &&
    looksLikeNvidiaModel(configuredGemini) &&
    !retired(configuredGemini)
      ? configuredGemini
      : undefined;

  const defaultGemini = DEFAULT_GENERATION_MODELS.filter(
    (entry) => entry.provider === "gemini",
  );
  const defaultNvidia = DEFAULT_GENERATION_MODELS.filter(
    (entry) => entry.provider === "nvidia",
  );

  const geminiModels: GenerationModelConfig[] = [];
  if (
    configuredGemini &&
    isGeminiModel(configuredGemini) &&
    !retired(configuredGemini)
  ) {
    geminiModels.push({ provider: "gemini", model: configuredGemini });
  }
  geminiModels.push(...defaultGemini);

  const nvidiaModels: GenerationModelConfig[] = [];
  const legacyNvidia =
    configuredNvidia &&
    looksLikeNvidiaModel(configuredNvidia) &&
    !retired(configuredNvidia)
      ? configuredNvidia
      : nvidiaFromGemini;
  if (legacyNvidia) {
    nvidiaModels.push({ provider: "nvidia", model: legacyNvidia });
  }
  nvidiaModels.push(...defaultNvidia);

  return dedupeModels([...geminiModels, ...nvidiaModels]);
}

export function getGenerationModels(): GenerationModelConfig[] {
  const configured = readEnv("GENERATION_MODELS");
  if (configured) {
    return parseConfiguredModels(configured);
  }
  return defaultChainWithLegacyOverrides();
}

export function getNvidiaBaseUrl(): string {
  return (readEnv("NVIDIA_BASE_URL") ?? DEFAULT_NVIDIA_BASE_URL).replace(
    /\/+$/,
    "",
  );
}

export function getGenerationConfig(): GenerationConfig {
  const models = getGenerationModels();
  const geminiModel =
    models.find((entry) => entry.provider === "gemini")?.model ??
    DEFAULT_GEMINI_MODEL;
  const nvidiaModel =
    models.find((entry) => entry.provider === "nvidia")?.model ??
    DEFAULT_NVIDIA_MODEL;

  return {
    geminiModel,
    nvidiaModel,
    models,
    nvidiaBaseUrl: getNvidiaBaseUrl(),
    hasGeminiKey: Boolean(readEnv("GEMINI_API_KEY")),
    hasNvidiaKey: Boolean(readEnv("NVIDIA_API_KEY")),
  };
}

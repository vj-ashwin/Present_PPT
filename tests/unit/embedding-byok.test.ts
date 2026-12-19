import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  embedContent: vi.fn(),
  loadByokKeys: vi.fn(),
  constructorConfigs: [] as Array<{ apiKey?: string }>,
}));

vi.mock("server-only", () => ({}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    readonly models = {
      embedContent: (...args: unknown[]) => mocks.embedContent(...args),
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

import { embedQuery, embedTexts } from "@/lib/retrieval/embedding";

describe("embedding BYOK isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.constructorConfigs.length = 0;
    mocks.loadByokKeys.mockResolvedValue({});
    vi.stubEnv("GEMINI_API_KEY", "server-gemini-embed-key");
    vi.stubEnv("NVIDIA_API_KEY", "server-nvidia-embed-key");
    vi.stubEnv("NVIDIA_BASE_URL", "https://nvidia.test/v1");
    vi.stubEnv("GEMINI_EMBEDDING_MODEL", "");
    vi.stubEnv("NVIDIA_EMBEDDING_MODEL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("rejects an own-key user querying an unconfigured NVIDIA provider without calling NVIDIA", async () => {
    mocks.loadByokKeys.mockResolvedValue({ geminiApiKey: "embed-own-gemini-key" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      embedQuery("kinematics", "nvidia", "user-1"),
    ).rejects.toThrow(/saved API keys do not include an NVIDIA key/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an own-key user querying an unconfigured Gemini provider without calling Gemini", async () => {
    mocks.loadByokKeys.mockResolvedValue({ nvidiaApiKey: "embed-own-nvidia-key" });

    await expect(
      embedQuery("kinematics", "gemini", "user-1"),
    ).rejects.toThrow(/saved API keys do not include a Gemini key/i);
    expect(mocks.embedContent).not.toHaveBeenCalled();
  });

  it("uses the user's own Gemini key for query embeddings", async () => {
    mocks.loadByokKeys.mockResolvedValue({ geminiApiKey: "embed-own-gemini-key" });
    mocks.embedContent.mockResolvedValue({
      embeddings: [{ values: [0.25, 0.75] }],
    });

    const result = await embedQuery("kinematics", "gemini", "user-1");

    expect(result).toMatchObject({
      embedding: [0.25, 0.75],
      provider: "gemini",
      dimensions: 2,
    });
    expect(mocks.constructorConfigs).toEqual([
      expect.objectContaining({ apiKey: "embed-own-gemini-key" }),
    ]);
    expect(JSON.stringify(mocks.constructorConfigs)).not.toContain(
      "server-gemini-embed-key",
    );
  });

  it("uses only the user's own key when embedding source chunks", async () => {
    mocks.loadByokKeys.mockResolvedValue({ geminiApiKey: "embed-own-gemini-key" });
    mocks.embedContent.mockResolvedValue({
      embeddings: [{ values: [1, 2, 3] }],
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const embedded = await embedTexts(["A source chunk"], {}, "user-1");

    expect(embedded).toHaveLength(1);
    expect(embedded[0]).toMatchObject({ provider: "gemini", embedding: [1, 2, 3] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.constructorConfigs)).not.toContain(
      "server-gemini-embed-key",
    );
  });

  it("uses server keys only when the user has no saved own keys", async () => {
    mocks.loadByokKeys.mockResolvedValue({});
    mocks.embedContent.mockResolvedValue({
      embeddings: [{ values: [0.5, 0.5] }],
    });

    const result = await embedQuery("kinematics", "gemini", "user-1");

    expect(result.embedding).toEqual([0.5, 0.5]);
    expect(mocks.constructorConfigs).toEqual([
      expect.objectContaining({ apiKey: "server-gemini-embed-key" }),
    ]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
  loadByokKeys: vi.fn(),
  isAdmin: { value: false },
  cooling: new Map<string, number>(),
  constructorConfigs: [] as Array<{ apiKey?: string }>,
}));

vi.mock("server-only", () => ({}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    readonly apiKey: string;
    readonly models: { generateContent: (...args: unknown[]) => unknown };
    constructor(config: { apiKey?: string }) {
      this.apiKey = config.apiKey ?? "";
      mocks.constructorConfigs.push(config);
      this.models = {
        generateContent: (...args: unknown[]) =>
          mocks.generateContent(this.apiKey, ...args),
      };
    }
  },
}));

vi.mock("@/lib/generation/key-tiers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/generation/key-tiers")>()),
  isVerifiedAdminUid: async () => mocks.isAdmin.value,
  cooldownSeconds: async (tier: string, provider: string) =>
    mocks.cooling.get(`${tier}_${provider}`) ?? 0,
  markTierUnavailable: async (tier: string, provider: string) => {
    mocks.cooling.set(`${tier}_${provider}`, 60);
  },
}));

vi.mock("@/lib/auth/byok", () => ({
  loadByokKeys: mocks.loadByokKeys,
  hasByokKey: vi.fn(async () => false),
}));

import {
  ProvidersUnavailableError,
  generateWithFallback,
} from "@/lib/generation/provider";
import { allowedTiers, getTierKeys } from "@/lib/generation/key-tiers";

function quotaError() {
  return Object.assign(new Error("RESOURCE_EXHAUSTED"), { status: 429 });
}

/** Gemini calls succeed unless the key being used is in the `spent` set. */
function keysSpent(spent: string[]) {
  mocks.generateContent.mockImplementation(async (key: string) => {
    if (spent.includes(key)) throw quotaError();
    return { text: `ok via ${key}` };
  });
}

const options = { retryBaseDelayMs: 0 };

describe("provider key cascade", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.constructorConfigs.length = 0;
    mocks.cooling.clear();
    mocks.isAdmin.value = false;
    mocks.loadByokKeys.mockResolvedValue({});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv(
      "GENERATION_MODELS",
      JSON.stringify([{ provider: "gemini", model: "gemini-test" }]),
    );
    vi.stubEnv("GEMINI_API_KEY", "t1-gemini");
    vi.stubEnv("User_Gemini_Api_Key", "t2-gemini");
    vi.stubEnv("Admin_Gemini_Api_Key", "t3-gemini");
    vi.stubEnv("NVIDIA_API_KEY", "");
    vi.stubEnv("NVIDIA_User_API_KEY", "");
    vi.stubEnv("NVIDIA_Admin_API_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    warnSpy.mockRestore();
  });

  it("only verified admins may use T3", () => {
    expect(allowedTiers(false)).toEqual(["T1", "T2"]);
    expect(allowedTiers(true)).toEqual(["T1", "T2", "T3"]);
  });

  it("ignores a tier key that duplicates an earlier tier", () => {
    vi.stubEnv("User_Gemini_Api_Key", "t1-gemini");
    expect(getTierKeys("T2").gemini).toBeUndefined();
  });

  it("starts on the shared key for everyone", async () => {
    keysSpent([]);
    const result = await generateWithFallback({ prompt: "x" }, { uid: "u", ...options });
    expect(result.text).toBe("ok via t1-gemini");
  });

  it("moves a normal user from T1 to T2 when T1 is exhausted", async () => {
    keysSpent(["t1-gemini"]);
    const result = await generateWithFallback({ prompt: "x" }, { uid: "u", ...options });
    expect(result.text).toBe("ok via t2-gemini");
    expect(mocks.cooling.get("T1_gemini")).toBe(60);
  });

  it("skips an exhausted tier on the next request", async () => {
    mocks.cooling.set("T1_gemini", 60);
    keysSpent([]);
    const result = await generateWithFallback({ prompt: "x" }, { uid: "u", ...options });
    expect(result.text).toBe("ok via t2-gemini");
    expect(mocks.generateContent.mock.calls.map((call) => call[0])).toEqual(["t2-gemini"]);
  });

  it("never gives a normal user the admin key", async () => {
    keysSpent(["t1-gemini", "t2-gemini"]);
    await expect(
      generateWithFallback({ prompt: "x" }, { uid: "u", ...options }),
    ).rejects.toBeInstanceOf(ProvidersUnavailableError);
    expect(mocks.generateContent.mock.calls.map((call) => call[0])).not.toContain("t3-gemini");
  });

  it("lets an admin fall through to T3 after T1 and T2", async () => {
    mocks.isAdmin.value = true;
    keysSpent(["t1-gemini", "t2-gemini"]);
    const result = await generateWithFallback({ prompt: "x" }, { uid: "admin", ...options });
    expect(result.text).toBe("ok via t3-gemini");
  });

  it("uses only the user's own key and never a server tier", async () => {
    mocks.loadByokKeys.mockResolvedValue({ geminiApiKey: "own-gemini" });
    keysSpent([]);
    const result = await generateWithFallback({ prompt: "x" }, { uid: "u", ...options });
    expect(result.text).toBe("ok via own-gemini");
    expect(new Set(mocks.generateContent.mock.calls.map((call) => call[0]))).toEqual(new Set(["own-gemini"]));
  });

  it("reports busy, not misconfigured, when every tier is cooling down", async () => {
    mocks.cooling.set("T1_gemini", 30);
    mocks.cooling.set("T2_gemini", 45);
    await expect(
      generateWithFallback({ prompt: "x" }, { uid: "u", ...options }),
    ).rejects.toMatchObject({ code: "PROVIDERS_BUSY", retryAfterSeconds: 30 });
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });
});

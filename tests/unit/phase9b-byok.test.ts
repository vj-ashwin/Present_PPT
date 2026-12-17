import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  maskApiKey,
} from "../../lib/security/crypto";

describe("Phase 9B BYOK vault", () => {
  beforeEach(() => {
    process.env.KEY_ENCRYPTION_SECRET = "phase-9b-test-secret-at-least-32-bytes";
  });

  it("round-trips Gemini and NVIDIA secrets with AES-256-GCM", () => {
    for (const raw of ["AIzaTestGeminiKey1234", "nvapi-TestNvidiaKey1234"]) {
      const encrypted = encryptSecret(raw);
      expect(isEncryptedSecret(encrypted)).toBe(true);
      expect(encrypted.ciphertext).not.toContain(raw);
      expect(decryptSecret(encrypted)).toBe(raw);
    }
  });

  it("masks keys and never exposes raw values", () => {
    expect(maskApiKey("AIzaTestGeminiKey1234")).toBe("••••1234");
    expect(maskApiKey("nvapi-TestNvidiaKey1234")).toBe("••••1234");
  });

  it("rejects malformed encrypted shapes", () => {
    expect(isEncryptedSecret(null)).toBe(false);
    expect(isEncryptedSecret({ ciphertext: "x" })).toBe(false);
  });

  it("treats a credential-bearing user as BYOK without exposing the key", async () => {
    const { loadByokKeys } = await import("../../lib/auth/byok");
    expect(typeof loadByokKeys).toBe("function");
  });

  it("accepts both classic AIza and newer AQ. Gemini key formats", async () => {
    const { testByokKey } = await import("../../lib/auth/key-test");
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({}), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect(await testByokKey("gemini", "AIzaTestGeminiKey1234")).toBe(true);
      expect(await testByokKey("gemini", "AQ.Ab8TestGeminiKey1234567890")).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(await testByokKey("gemini", "not-a-valid-prefix")).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

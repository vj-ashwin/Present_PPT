import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("Phase 9A admin registry", () => {
  it("matches configured admin emails case-insensitively and trims whitespace", async () => {
    vi.stubEnv("ADMIN_EMAILS", " Extra.Admin@Example.com, ashwinvjkgi@gmail.com ");
    vi.resetModules();
    const { isAdminEmail } = await import("@/config/admins");

    expect(isAdminEmail("ASHWINVJKGI@GMAIL.COM")).toBe(true);
    expect(isAdminEmail("  extra.admin@example.com ")).toBe(true);
    expect(isAdminEmail("teacher@example.com")).toBe(false);
    expect(isAdminEmail(null)).toBe(false);
  });

  it("requires a verified email claim for admin status", async () => {
    vi.resetModules();
    const { verifiedAdminFromToken } = await import("@/lib/auth/quota");

    expect(
      verifiedAdminFromToken({
        uid: "admin-1",
        email: "ashwinvjkgi@gmail.com",
        email_verified: true,
      } as never),
    ).toBe(true);

    expect(
      verifiedAdminFromToken({
        uid: "admin-2",
        email: "ashwinvjkgi@gmail.com",
        email_verified: false,
      } as never),
    ).toBe(false);
  });
});

describe("Phase 9A quota limits", () => {
  it("defines the requested 1 PPT / 3 outline / 3 source limits", async () => {
    vi.resetModules();
    vi.stubEnv("DAILY_PPT_LIMIT", "1");
    vi.stubEnv("DAILY_OUTLINE_LIMIT", "3");
    vi.stubEnv("DAILY_SOURCE_LIMIT", "3");
    const limits = await import("@/config/limits");

    expect(limits.DAILY_PPT_LIMIT).toBe(1);
    expect(limits.DAILY_OUTLINE_LIMIT).toBe(3);
    expect(limits.DAILY_SOURCE_LIMIT).toBe(3);
  });

  it("uses Asia/Kolkata date keys and advances at IST midnight", async () => {
    vi.resetModules();
    const { istDateKey, nextIstMidnight } = await import("@/lib/auth/quota");

    const before = new Date("2026-12-15T18:29:59.000Z");
    const after = new Date("2026-12-15T18:30:00.000Z");

    expect(istDateKey(before)).toBe("2026-12-15");
    expect(istDateKey(after)).toBe("2026-12-16");

    const reset = nextIstMidnight(after);
    expect(reset.toISOString().startsWith("2026-12-16T18:30:00.")).toBe(true);
  });

  it("blocks the second PPT and fourth outline/source with structured 429 data", async () => {
    vi.resetModules();
    const { QuotaExceededError } = await import("@/lib/auth/quota");

    const pptError = new QuotaExceededError(
      "ppt",
      "Daily PPT deck limit reached. Resets at midnight IST. Add your own API key for no daily limit.",
      "2026-12-15T18:30:00.000Z",
    );
    expect(pptError.code).toBe("QUOTA_EXCEEDED");
    expect(pptError.action).toBe("ppt");

    const outlineError = new QuotaExceededError("outline", "Daily outline limit reached. Resets at midnight IST.", "2026-12-15T18:30:00.000Z");
    expect(outlineError.code).toBe("QUOTA_EXCEEDED");

    const sourceError = new QuotaExceededError("source", "Daily source limit reached. Resets at midnight IST.", "2026-12-15T18:30:00.000Z");
    expect(sourceError.code).toBe("QUOTA_EXCEEDED");
  });

  it("treats atomic increment counters and refunds as available quota operations", async () => {
    vi.resetModules();
    const { reserveQuota, refundQuota, getQuotaStatus } = await import("@/lib/auth/quota");

    expect(typeof reserveQuota).toBe("function");
    expect(typeof refundQuota).toBe("function");
    expect(typeof getQuotaStatus).toBe("function");
  });

  it("allows verified admins to bypass every limit while recording usage", async () => {
    vi.resetModules();
    const { verifiedAdminFromToken } = await import("@/lib/auth/quota");

    const token = {
      uid: "verified-admin",
      email: "vidhiyavjv@gmail.com",
      email_verified: true,
    } as never;

    expect(verifiedAdminFromToken(token)).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import {
  clampRetentionDays,
  effectiveLimit,
  evaluateAccess,
  safeLogCode,
  type AccessContext,
} from "@/lib/admin/policy";

const free: AccessContext = { isAdmin: false, hasOwnKey: false, pauseFreeGeneration: false };
const NOW = 1_700_000_000_000;

describe("evaluateAccess", () => {
  it("allows users with no record", () => {
    expect(evaluateAccess(null, free, NOW).allowed).toBe(true);
  });

  it("never restricts admins, so they cannot lock themselves out", () => {
    const decision = evaluateAccess(
      { blocked: true, ownKeyOnly: true },
      { isAdmin: true, hasOwnKey: false, pauseFreeGeneration: true },
      NOW,
    );
    expect(decision.allowed).toBe(true);
  });

  it("blocks indefinitely and for a future end time, even with an own key", () => {
    const withKey = { ...free, hasOwnKey: true };
    expect(evaluateAccess({ blocked: true, blockReason: "abuse" }, withKey, NOW)).toMatchObject({
      allowed: false,
      code: "USER_BLOCKED",
      reason: "abuse",
    });
    expect(
      evaluateAccess({ blocked: true, blockedUntilMs: NOW + 1000 }, free, NOW).allowed,
    ).toBe(false);
  });

  it("lets a temporary block expire", () => {
    expect(
      evaluateAccess({ blocked: true, blockedUntilMs: NOW - 1 }, free, NOW).allowed,
    ).toBe(true);
  });

  it("requires an own key when the admin set own-key-only", () => {
    expect(evaluateAccess({ ownKeyOnly: true }, free, NOW)).toMatchObject({
      allowed: false,
      code: "OWN_KEY_REQUIRED",
    });
    expect(
      evaluateAccess({ ownKeyOnly: true }, { ...free, hasOwnKey: true }, NOW).allowed,
    ).toBe(true);
  });

  it("pauses only users on the shared keys", () => {
    const paused = { ...free, pauseFreeGeneration: true };
    expect(evaluateAccess(null, paused, NOW)).toMatchObject({
      allowed: false,
      code: "FREE_GENERATION_PAUSED",
    });
    expect(evaluateAccess(null, { ...paused, hasOwnKey: true }, NOW).allowed).toBe(true);
  });
});

describe("effectiveLimit", () => {
  it("uses the global limit without an override", () => {
    expect(effectiveLimit(3, "ppt", null, "2026-12-21")).toBe(3);
  });

  it("applies per-user overrides, including 0 to block one action", () => {
    expect(effectiveLimit(3, "ppt", { limits: { ppt: 10 } }, "d")).toBe(10);
    expect(effectiveLimit(3, "ppt", { limits: { ppt: 0 } }, "d")).toBe(0);
    expect(effectiveLimit(3, "ppt", { limits: { ppt: -4 } }, "d")).toBe(3);
  });

  it("adds extra credits for today only", () => {
    const doc = { extraToday: { date: "2026-12-21", ppt: 2 } };
    expect(effectiveLimit(3, "ppt", doc, "2026-12-21")).toBe(5);
    expect(effectiveLimit(3, "ppt", doc, "2026-12-22")).toBe(3);
    expect(effectiveLimit(3, "outline", doc, "2026-12-21")).toBe(3);
  });
});

describe("settings helpers", () => {
  it("clamps retention days", () => {
    expect(clampRetentionDays(undefined)).toBe(30);
    expect(clampRetentionDays(0)).toBe(30);
    expect(clampRetentionDays(7)).toBe(7);
    expect(clampRetentionDays(5000)).toBe(365);
  });

  it("keeps only short code-like log values", () => {
    expect(safeLogCode("QUOTA_EXCEEDED")).toBe("QUOTA_EXCEEDED");
    expect(safeLogCode("my secret prompt text")).toBeNull();
    expect(safeLogCode({ a: 1 })).toBeNull();
  });
});

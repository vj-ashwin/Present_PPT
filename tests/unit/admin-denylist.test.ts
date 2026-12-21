import { describe, expect, it } from "vitest";
import { evaluateAccess, isEmailDenied } from "@/lib/admin/policy";

describe("denylist", () => {
  it("matches full emails and domains, case-insensitively", () => {
    const list = ["bad@x.com", "@spam.org", "evil.net"];
    expect(isEmailDenied("BAD@x.com", list)).toBe(true);
    expect(isEmailDenied("any@spam.org", list)).toBe(true);
    expect(isEmailDenied("a@evil.net", list)).toBe(true);
    expect(isEmailDenied("good@x.com", list)).toBe(false);
    expect(isEmailDenied(null, list)).toBe(false);
  });

  it("blocks denied and suspended users but never admins", () => {
    const ctx = { isAdmin: false, hasOwnKey: true, pauseFreeGeneration: false };
    expect(evaluateAccess(null, { ...ctx, denied: true }, 0).code).toBe("USER_BLOCKED");
    expect(evaluateAccess({ suspended: true }, ctx, 0).code).toBe("USER_BLOCKED");
    expect(evaluateAccess({ suspended: true }, { ...ctx, isAdmin: true, denied: true }, 0).allowed).toBe(true);
  });
});

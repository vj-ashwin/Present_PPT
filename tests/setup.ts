import { vi } from "vitest";

// Unit tests must never reach a real Firestore. Admin-panel hooks (activity
// logs, per-user block records) are no-ops by default; tests for those modules
// import the real implementation with `vi.importActual`.
vi.mock("server-only", () => ({}));

vi.mock("@/lib/admin/logs", () => ({
  logActivity: vi.fn(async () => undefined),
}));

vi.mock("@/lib/admin/access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/admin/access")>(
    "@/lib/admin/access",
  );
  return {
    ...actual,
    getAdminUserDoc: vi.fn(async () => null),
    assertUserAllowed: vi.fn(async () => undefined),
    assertNotOwnKeyOnly: vi.fn(async () => undefined),
  };
});

vi.mock("@/lib/admin/settings", () => ({
  getAdminSettings: vi.fn(async () => ({
    logRetentionDays: 30,
    pauseFreeGeneration: false,
    maintenanceMessage: null,
    limits: {},
    globalDailyCap: null,
    denylist: [],
  })),
  invalidateAdminSettings: vi.fn(),
}));

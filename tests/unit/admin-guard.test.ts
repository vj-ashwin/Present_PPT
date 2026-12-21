import { describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ token: { uid: "u", email: "x@y.com", email_verified: true } }));
vi.mock("@/lib/firebase/api-auth", () => ({
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number) {
      super(message);
    }
  },
  requireVerifiedToken: async () => hoisted.token,
}));
vi.mock("@/lib/auth/quota", () => ({
  verifiedAdminFromToken: (t: { email: string }) => t.email === "admin@y.com",
}));

import { requireAdmin } from "@/lib/admin/guard";

describe("requireAdmin", () => {
  it("hides the admin API from non-admins with a 404", async () => {
    await expect(requireAdmin({} as never)).rejects.toMatchObject({ status: 404 });
  });

  it("lets a verified admin through", async () => {
    hoisted.token.email = "admin@y.com";
    await expect(requireAdmin({} as never)).resolves.toBe(hoisted.token);
  });
});

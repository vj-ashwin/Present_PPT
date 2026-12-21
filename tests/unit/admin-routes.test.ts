import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  token: { uid: "u", email: "x@y.com", email_verified: true } as Record<string, unknown>,
}));

vi.mock("@/lib/firebase/api-auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/firebase/api-auth")>("@/lib/firebase/api-auth");
  return { ...actual, requireVerifiedToken: async () => h.token };
});
vi.mock("@/lib/admin/queries", () => ({
  getOverview: async () => ({ ok: "overview" }),
  listUsers: async () => ({ users: [] }),
  getUserDetail: async () => ({ ok: "detail" }),
  listLogs: async () => ({ logs: [] }),
  listAudit: async () => ({ entries: [] }),
}));
vi.mock("@/lib/admin/actions", () => ({
  performUserAction: async () => ({ ok: true, message: "done" }),
  performGlobalAction: async () => ({ ok: true, message: "saved" }),
}));

import { GET as overview } from "@/app/api/admin/overview/route";
import { GET as users } from "@/app/api/admin/users/route";
import { GET as userDetail } from "@/app/api/admin/users/[uid]/route";
import { GET as logs } from "@/app/api/admin/logs/route";
import { GET as audit } from "@/app/api/admin/audit/route";
import { POST as userActions } from "@/app/api/admin/users/[uid]/actions/route";
import { POST as globalSettings } from "@/app/api/admin/settings/route";

const request = (body?: unknown) =>
  ({
    headers: new Headers(),
    nextUrl: new URL("http://localhost/api/admin/x"),
    json: async () => body,
  }) as never;
const ctx = { params: Promise.resolve({ uid: "u1" }) };

const getRoutes: Array<[string, () => Promise<Response>]> = [
  ["overview", () => overview(request())],
  ["users", () => users(request())],
  ["user detail", () => userDetail(request(), ctx)],
  ["logs", () => logs(request())],
  ["audit", () => audit(request())],
];
const postRoutes: Array<[string, () => Promise<Response>]> = [
  ["user actions", () => userActions(request({ action: "unblock", reason: "fine" }), ctx)],
  ["settings", () => globalSettings(request({ action: "updateSettings", reason: "fine", pauseFreeGeneration: true }))],
];

describe.each([...getRoutes, ...postRoutes])("/api/admin %s", (_name, call) => {
  beforeEach(() => {
    h.token = { uid: "u", email: "x@y.com", email_verified: true };
  });

  it("returns 404 to a signed-in non-admin", async () => {
    expect((await call()).status).toBe(404);
  });

  it("returns 404 to an admin email that is not verified", async () => {
    h.token = { uid: "a", email: "ashwinvjkgi@gmail.com", email_verified: false };
    expect((await call()).status).toBe(404);
  });

  it("allows a verified admin", async () => {
    h.token = { uid: "a", email: "ashwinvjkgi@gmail.com", email_verified: true };
    expect((await call()).status).toBe(200);
  });
});

describe("admin action input validation", () => {
  it("requires a reason", async () => {
    h.token = { uid: "a", email: "ashwinvjkgi@gmail.com", email_verified: true };
    const response = await userActions(request({ action: "unblock", reason: "" }), ctx);
    expect(response.status).toBe(400);
  });

  it("rejects unknown actions", async () => {
    h.token = { uid: "a", email: "ashwinvjkgi@gmail.com", email_verified: true };
    const response = await globalSettings(request({ action: "dropEverything", reason: "fine" }));
    expect(response.status).toBe(400);
  });
});

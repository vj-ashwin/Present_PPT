import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ verifyIdToken: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminAuth: () => ({ verifyIdToken: hoisted.verifyIdToken }),
  getAdminDb: vi.fn(),
}));

import { GET as imageProxy } from "@/app/api/image-proxy/route";
import { requireVerifiedToken } from "@/lib/firebase/api-auth";
import { isRateLimited } from "@/lib/security/rate-limit";
import { loadZipWithinLimits } from "@/lib/sources/zip-limits";
import { articleUrlSchema } from "@/lib/validation/source-schema";
import { validateMermaidSyntax } from "@/lib/visuals/mermaid";
import { MERMAID_CONFIG } from "@/lib/visuals/mermaid-config";

describe("diagram code", () => {
  it("renders with the strict security level", () => {
    expect(MERMAID_CONFIG.securityLevel).toBe("strict");
  });

  it.each([
    'click A "javascript:alert(1)"',
    'click A href "https://example.com"',
    "A --> C; click A call run()",
    '%%{init: {"securityLevel": "loose"}}%%',
  ])("rejects %s", (line) => {
    expect(validateMermaidSyntax(`flowchart TD\n  A --> B\n  ${line}`).valid).toBe(false);
  });

  it("still accepts ordinary labels", () => {
    expect(
      validateMermaidSyntax('flowchart TD\n  A["Click here"] --> B["Callback"]').valid,
    ).toBe(true);
  });
});

describe("article addresses", () => {
  it.each([
    "http://localhost/a",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://169.254.169.254/latest",
    "http://172.16.0.1/",
    "http://metadata.google.internal/",
  ])("blocks %s", (url) => {
    expect(articleUrlSchema.safeParse(url).success).toBe(false);
  });

  it("allows public addresses that only look private", () => {
    expect(articleUrlSchema.safeParse("http://172.160.1.1/page").success).toBe(true);
  });
});

describe("image proxy", () => {
  afterEach(() => vi.unstubAllGlobals());

  const request = (url: string, ip: string) =>
    new NextRequest(`http://localhost/api/image-proxy?url=${encodeURIComponent(url)}`, {
      headers: { "x-forwarded-for": ip },
    });

  it("does not follow a redirect to another host", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await imageProxy(request("https://pixabay.com/a.jpg", "1.1.1.1"));

    expect(response.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops an oversized image without a declared size", async () => {
    let sent = 0;
    const body = new ReadableStream({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
        if (sent > 50) controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { headers: { "content-type": "image/jpeg" } })),
    );

    const response = await imageProxy(request("https://pixabay.com/big.jpg", "1.1.1.2"));

    expect(response.status).toBe(502);
    expect(sent).toBeLessThan(15);
  });
});

describe("rate limiter", () => {
  it("limits each key and starts again after the window", () => {
    expect(isRateLimited("k", 2, 1000, 0)).toBe(false);
    expect(isRateLimited("k", 2, 1000, 1)).toBe(false);
    expect(isRateLimited("k", 2, 1000, 2)).toBe(true);
    expect(isRateLimited("other", 2, 1000, 2)).toBe(false);
    expect(isRateLimited("k", 2, 1000, 1001)).toBe(false);
  });
});

describe("Office file limits", () => {
  it("rejects a small archive that unpacks to a large one", async () => {
    const zip = new JSZip();
    zip.file("big.xml", "0".repeat(2_000_000));
    const data = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
    expect(data.byteLength).toBeLessThan(20_000);

    await expect(loadZipWithinLimits(data, { maxBytes: 1_000_000 })).rejects.toThrow(/too large/);
    await expect(loadZipWithinLimits(data)).resolves.toBeDefined();
  });

  it("rejects too many files", async () => {
    const zip = new JSZip();
    for (let index = 0; index < 5; index += 1) zip.file(`${index}.xml`, "x");
    const data = await zip.generateAsync({ type: "arraybuffer" });
    await expect(loadZipWithinLimits(data, { maxEntries: 4 })).rejects.toThrow(/too large/);
  });
});

describe("revoked accounts", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    hoisted.verifyIdToken.mockReset();
  });

  const request = () =>
    new NextRequest("http://localhost/api/x", { headers: { authorization: "Bearer t" } });
  const token = (uid: string) => ({ uid, auth_time: 1 });

  function answer(uid: string, accountError?: { code: string }) {
    hoisted.verifyIdToken.mockImplementation(async (_token: string, revoked?: boolean) => {
      if (revoked && accountError) throw accountError;
      return token(uid);
    });
  }

  it("refuses a suspended account at once on strict routes", async () => {
    answer("r1");
    await requireVerifiedToken(request());
    answer("r1", { code: "auth/user-disabled" });
    await expect(requireVerifiedToken(request(), { checkRevoked: true })).rejects.toMatchObject({
      status: 401,
    });
  });

  it("asks once a minute on other routes", async () => {
    answer("r2");
    await requireVerifiedToken(request());
    await requireVerifiedToken(request());
    const checks = hoisted.verifyIdToken.mock.calls.filter(([, revoked]) => revoked === true);
    expect(checks).toHaveLength(1);
  });

  it("keeps ordinary routes working when the account lookup is down", async () => {
    answer("r3", { code: "auth/internal-error" });
    await expect(requireVerifiedToken(request())).resolves.toMatchObject({ uid: "r3" });
    await expect(requireVerifiedToken(request(), { checkRevoked: true })).rejects.toMatchObject({
      status: 503,
    });
  });
});

describe("Firestore rules", () => {
  it("grants clients no write access anywhere", () => {
    const rules = readFileSync("firestore.rules", "utf8");
    const writes = rules.match(/allow [^:;]*(?:write|create|update|delete)[^:;]*:[^;]+;/g) ?? [];
    expect(writes.length).toBeGreaterThan(0);
    for (const rule of writes) expect(rule).toMatch(/: if false;$/);
  });
});

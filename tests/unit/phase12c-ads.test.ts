import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdSlot } from "@/components/public/ad-slot";
import { GuideBody } from "@/components/public/guide-body";
import { isProductionDeployment } from "@/config/ads";
import { shouldShowAds, type AdDecisionInput } from "@/lib/ads/should-show-ads";
import { toViewer } from "@/lib/ads/viewer";

vi.mock("next/navigation", () => ({
  usePathname: () => "/guides/a",
  useRouter: () => ({ replace: vi.fn() }),
}));

const eligible: AdDecisionInput = {
  pathname: "/guides/a",
  isAdmin: false,
  isProduction: true,
  consentReady: true,
  pageReviewed: true,
  wordCount: 600,
  adsEnabled: true,
  clientIdSet: true,
};

afterEach(() => vi.unstubAllEnvs());

describe("shouldShowAds", () => {
  it.each(["/guides/a", "/gallery/a"])("allows an eligible page at %s", (pathname) => {
    expect(shouldShowAds({ ...eligible, pathname })).toBe(true);
  });

  it.each([
    "/",
    "/about",
    "/contact",
    "/privacy-policy",
    "/terms",
    "/signin",
    "/settings",
    "/dashboard",
    "/projects",
    "/projects/abc",
    "/admin",
    "/guides",
    "/guides/",
    "/guides/a/b",
    "/gallery",
  ])("never allows %s", (pathname) => {
    expect(shouldShowAds({ ...eligible, pathname })).toBe(false);
  });

  it.each<[string, Partial<AdDecisionInput>]>([
    ["an admin", { isAdmin: true }],
    ["a non-production build", { isProduction: false }],
    ["unresolved consent", { consentReady: false }],
    ["an unreviewed page", { pageReviewed: false }],
    ["a short page", { wordCount: 599 }],
    ["ads disabled", { adsEnabled: false }],
    ["no client id", { clientIdSet: false }],
  ])("blocks %s", (_name, change) => {
    expect(shouldShowAds({ ...eligible, ...change })).toBe(false);
  });
});

describe("ad placement", () => {
  it("treats preview deployments as non-production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(isProductionDeployment()).toBe(false);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(isProductionDeployment()).toBe(true);
  });

  it("hides ads from an admin's account", () => {
    const viewer = toViewer({ quota: { role: "Admin" } });
    expect(viewer.isAdmin).toBe(true);
    expect(shouldShowAds({ ...eligible, ...viewer })).toBe(false);
  });

  it.each(["BYOK", "Free Tier"] as const)("shows ads to a %s account", (role) => {
    expect(shouldShowAds({ ...eligible, ...toViewer({ quota: { role } }) })).toBe(true);
  });

  it("renders nothing while ads are disabled", () => {
    vi.stubEnv("NEXT_PUBLIC_ADS_ENABLED", "false");
    const slot = createElement(AdSlot, {
      slot: "1",
      pageReviewed: true,
      wordCount: 700,
      isProduction: true,
    });
    expect(renderToStaticMarkup(slot)).toBe("");
  });

  it("puts the break between sections of a guide", async () => {
    const element = await GuideBody({
      source: "## One\n\nA\n\n## Two\n\nB",
      adBreak: createElement("hr"),
    });
    expect(renderToStaticMarkup(element)).toMatch(/A<\/p>\s*<hr\/>\s*<h2[^>]*>Two/);
  });
});

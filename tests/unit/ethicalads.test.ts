import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EthicalAd } from "@/components/ads/EthicalAd";
import { getAdsConfig } from "@/config/ads";
import { isEthicalAdRoute } from "@/config/ethicalads";

const viewer = vi.hoisted(() => ({ current: { isAdmin: false } }));

vi.mock("next/navigation", () => ({ usePathname: () => "/guides/a" }));
vi.mock("@/components/ads/use-viewer", () => ({ useViewer: () => viewer.current }));

const render = () => renderToStaticMarkup(createElement(EthicalAd));

afterEach(() => {
  viewer.current = { isAdmin: false };
  vi.unstubAllEnvs();
});

describe("EthicalAds", () => {
  it.each(["/dashboard", "/guides/a", "/gallery/a"])("allows %s", (pathname) => {
    expect(isEthicalAdRoute(pathname)).toBe(true);
  });

  it.each(["/", "/signin", "/admin", "/settings", "/projects", "/projects/abc", "/guides", "/gallery"])(
    "never allows %s",
    (pathname) => {
      expect(isEthicalAdRoute(pathname)).toBe(false);
    },
  );

  it("renders nothing without a publisher id", () => {
    vi.stubEnv("NEXT_PUBLIC_ETHICALADS_PUBLISHER_ID", "");
    expect(render()).toBe("");
  });

  it("renders a themed text placement once the id is set", () => {
    vi.stubEnv("NEXT_PUBLIC_ETHICALADS_PUBLISHER_ID", "test-publisher");
    const html = render();
    expect(html).toContain('data-ea-publisher="test-publisher"');
    expect(html).toContain('data-ea-type="text"');
    expect(html).toContain("data-ea-dark-selector");
  });

  it("hides the ad from admins", () => {
    vi.stubEnv("NEXT_PUBLIC_ETHICALADS_PUBLISHER_ID", "test-publisher");
    viewer.current = { isAdmin: true };
    expect(render()).toBe("");
  });

  it("switches AdSense off while an EthicalAds id is set", () => {
    vi.stubEnv("NEXT_PUBLIC_ADS_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_ETHICALADS_PUBLISHER_ID", "test-publisher");
    expect(getAdsConfig().enabled).toBe(false);
  });
});

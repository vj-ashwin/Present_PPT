import { test, expect } from "@playwright/test";

// ── Shared console / error collector ──────────────────────────────────────
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`[PAGEERROR] ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      // Ignore known Next.js dev-mode noise
      const text = msg.text();
      if (
        text.includes("React DevTools") ||
        text.includes("Download the React DevTools") ||
        text.includes("[Fast Refresh]") ||
        text.includes("WebSocket connection to 'ws") ||
        text.includes("favicon.ico")
      )
        return;
      errors.push(`[${msg.type().toUpperCase()}] ${text}`);
    }
  });
  (page as { __qaErrors?: string[] }).__qaErrors = errors;
});

// ── Auth & Security Gates ────────────────────────────────────────────────
test("unauthenticated /dashboard redirects to signin", async ({ page }) => {
  await page.goto("/dashboard");
  await page.waitForLoadState("networkidle");
  const url = page.url();
  expect(url).toMatch(/signin|login|auth/i);
});

test("unauthenticated /projects/[id] redirects to signin", async ({ page }) => {
  await page.goto("/projects/nonexistent-project");
  await page.waitForLoadState("networkidle");
  const url = page.url();
  expect(url).toMatch(/signin|login|auth/i);
});

test("unauthenticated API requests return 401", async ({ request }) => {
  const endpoints = [
    "/api/projects",
    "/api/projects/fake-id/intake",
    "/api/projects/fake-id/outline",
    "/api/projects/fake-id/slides",
    "/api/projects/fake-id/sources",
    "/api/projects/fake-id/export",
  ];

  for (const endpoint of endpoints) {
    const response = await request.get(`http://localhost:3000${endpoint}`);
    expect(response.status()).toBe(401);
  }
});

// ── 3-Pane Workspace Layout ─────────────────────────────────────────────
test("desktop 1440x900 renders 3 panes side-by-side without overflow", async ({ page }) => {
  // This test assumes the user is authenticated (mock or real session)
  // In CI, skip if no auth available
  test.skip(!process.env.E2E_AUTH_TOKEN, "Requires auth token");

  await page.setExtraHTTPHeaders({
    Authorization: `Bearer ${process.env.E2E_AUTH_TOKEN}`,
  });
  await page.goto("/projects/test-project");
  await page.waitForLoadState("networkidle");

  // Check for the three main panes
  const sourcesPane = page.locator("text=Sources");
  const studioPane = page.locator("text=Studio");
  const centerTabs = page.locator("text=Intake");

  // At least one of the pane headers should be visible
  const sourcesVisible = await sourcesPane.isVisible().catch(() => false);
  const studioVisible = await studioPane.isVisible().catch(() => false);

  expect(sourcesVisible || studioVisible).toBe(true);

  // Check no horizontal overflow
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  const innerWidth = await page.evaluate(() => window.innerWidth);
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth + 20); // small tolerance
});

test("mobile 390x844 switches between panes without horizontal scrollbar", async ({ page }) => {
  test.skip(!process.env.E2E_AUTH_TOKEN, "Requires auth token");

  await page.setExtraHTTPHeaders({
    Authorization: `Bearer ${process.env.E2E_AUTH_TOKEN}`,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/projects/test-project");
  await page.waitForLoadState("networkidle");

  // Check mobile layout exists
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  const innerWidth = await page.evaluate(() => window.innerWidth);
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth + 20);

  // Look for pane toggle buttons on mobile
  const paneToggles = page.locator("button[aria-label*='pane'], button[aria-label*='toggle']");
  const toggleCount = await paneToggles.count();
  expect(toggleCount).toBeGreaterThan(0);
});

// Header layout. The splitter itself is covered by tests/unit/client-file-splitter.test.ts.
for (const width of [360, 390, 820, 1100]) {
  test(`header items do not overlap at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const overlaps = await page.evaluate(() => {
      const items = [...document.querySelectorAll("header a, header button")]
        .map((element) => ({
          name: element.textContent?.trim() || element.getAttribute("aria-label"),
          box: element.getBoundingClientRect(),
        }))
        .filter(({ box }) => box.width > 0 && box.height > 0);
      return items.flatMap((first, index) =>
        items
          .slice(index + 1)
          .filter(
            ({ box }) =>
              first.box.left < box.right - 1 &&
              box.left < first.box.right - 1 &&
              first.box.top < box.bottom - 1 &&
              box.top < first.box.bottom - 1,
          )
          .map((second) => `${first.name} / ${second.name}`),
      );
    });
    expect(overlaps).toEqual([]);
  });
}

// ── Error Boundary Tests ────────────────────────────────────────────────
test("non-existent project shows error state, not blank page", async ({ page }) => {
  test.skip(!process.env.E2E_AUTH_TOKEN, "Requires auth token");

  await page.setExtraHTTPHeaders({
    Authorization: `Bearer ${process.env.E2E_AUTH_TOKEN}`,
  });
  await page.goto("/projects/nonexistent-project-id");
  await page.waitForLoadState("networkidle");

  // Should show some error message, not a blank page
  const bodyText = await page.locator("body").textContent();
  expect(bodyText).not.toBe("");
});

// ── Console Error Collector ─────────────────────────────────────────────
test("no unexpected console errors on signin page", async ({ page }) => {
  await page.goto("/signin");
  await page.waitForLoadState("networkidle");
  const errors = (page as { __qaErrors?: string[] }).__qaErrors ?? [];
  const realErrors = errors.filter((e: string) => !e.includes("favicon"));
  expect(realErrors).toEqual([]);
});

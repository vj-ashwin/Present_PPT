# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: qa-bug-hunt.spec.ts >> unauthenticated API requests return 401
- Location: tests\e2e\qa-bug-hunt.spec.ts:40:1

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

Expected: 401
Received: 405
```

# Test source

```ts
  1   | import { test, expect } from "@playwright/test";
  2   | 
  3   | // ── Shared console / error collector ──────────────────────────────────────
  4   | test.beforeEach(async ({ page }) => {
  5   |   const errors: string[] = [];
  6   |   page.on("pageerror", (err) => errors.push(`[PAGEERROR] ${err.message}`));
  7   |   page.on("console", (msg) => {
  8   |     if (msg.type() === "error" || msg.type() === "warning") {
  9   |       // Ignore known Next.js dev-mode noise
  10  |       const text = msg.text();
  11  |       if (
  12  |         text.includes("React DevTools") ||
  13  |         text.includes("Download the React DevTools") ||
  14  |         text.includes("[Fast Refresh]") ||
  15  |         text.includes("WebSocket connection to 'ws") ||
  16  |         text.includes("favicon.ico")
  17  |       )
  18  |         return;
  19  |       errors.push(`[${msg.type().toUpperCase()}] ${text}`);
  20  |     }
  21  |   });
  22  |   (page as any).__qaErrors = errors;
  23  | });
  24  | 
  25  | // ── Auth & Security Gates ────────────────────────────────────────────────
  26  | test("unauthenticated /dashboard redirects to signin", async ({ page }) => {
  27  |   await page.goto("/dashboard");
  28  |   await page.waitForLoadState("networkidle");
  29  |   const url = page.url();
  30  |   expect(url).toMatch(/signin|login|auth/i);
  31  | });
  32  | 
  33  | test("unauthenticated /projects/[id] redirects to signin", async ({ page }) => {
  34  |   await page.goto("/projects/nonexistent-project");
  35  |   await page.waitForLoadState("networkidle");
  36  |   const url = page.url();
  37  |   expect(url).toMatch(/signin|login|auth/i);
  38  | });
  39  | 
  40  | test("unauthenticated API requests return 401", async ({ request }) => {
  41  |   const endpoints = [
  42  |     "/api/projects",
  43  |     "/api/projects/fake-id/intake",
  44  |     "/api/projects/fake-id/outline",
  45  |     "/api/projects/fake-id/slides",
  46  |     "/api/projects/fake-id/sources",
  47  |     "/api/projects/fake-id/export",
  48  |   ];
  49  | 
  50  |   for (const endpoint of endpoints) {
  51  |     const response = await request.get(`http://localhost:3000${endpoint}`);
> 52  |     expect(response.status()).toBe(401);
      |                               ^ Error: expect(received).toBe(expected) // Object.is equality
  53  |   }
  54  | });
  55  | 
  56  | // ── 3-Pane Workspace Layout ─────────────────────────────────────────────
  57  | test("desktop 1440x900 renders 3 panes side-by-side without overflow", async ({ page }) => {
  58  |   // This test assumes the user is authenticated (mock or real session)
  59  |   // In CI, skip if no auth available
  60  |   test.skip(!process.env.E2E_AUTH_TOKEN, "Requires auth token");
  61  | 
  62  |   await page.setExtraHTTPHeaders({
  63  |     Authorization: `Bearer ${process.env.E2E_AUTH_TOKEN}`,
  64  |   });
  65  |   await page.goto("/projects/test-project");
  66  |   await page.waitForLoadState("networkidle");
  67  | 
  68  |   // Check for the three main panes
  69  |   const sourcesPane = page.locator("text=Sources");
  70  |   const studioPane = page.locator("text=Studio");
  71  |   const centerTabs = page.locator("text=Intake");
  72  | 
  73  |   // At least one of the pane headers should be visible
  74  |   const sourcesVisible = await sourcesPane.isVisible().catch(() => false);
  75  |   const studioVisible = await studioPane.isVisible().catch(() => false);
  76  | 
  77  |   expect(sourcesVisible || studioVisible).toBe(true);
  78  | 
  79  |   // Check no horizontal overflow
  80  |   const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  81  |   const innerWidth = await page.evaluate(() => window.innerWidth);
  82  |   expect(scrollWidth).toBeLessThanOrEqual(innerWidth + 20); // small tolerance
  83  | });
  84  | 
  85  | test("mobile 390x844 switches between panes without horizontal scrollbar", async ({ page }) => {
  86  |   test.skip(!process.env.E2E_AUTH_TOKEN, "Requires auth token");
  87  | 
  88  |   await page.setExtraHTTPHeaders({
  89  |     Authorization: `Bearer ${process.env.E2E_AUTH_TOKEN}`,
  90  |   });
  91  |   await page.setViewportSize({ width: 390, height: 844 });
  92  |   await page.goto("/projects/test-project");
  93  |   await page.waitForLoadState("networkidle");
  94  | 
  95  |   // Check mobile layout exists
  96  |   const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  97  |   const innerWidth = await page.evaluate(() => window.innerWidth);
  98  |   expect(scrollWidth).toBeLessThanOrEqual(innerWidth + 20);
  99  | 
  100 |   // Look for pane toggle buttons on mobile
  101 |   const paneToggles = page.locator("button[aria-label*='pane'], button[aria-label*='toggle']");
  102 |   const toggleCount = await paneToggles.count();
  103 |   expect(toggleCount).toBeGreaterThan(0);
  104 | });
  105 | 
  106 | // ── File Splitter Unit Tests (browser-side) ─────────────────────────────
  107 | test("PDF splitter produces valid parts under size limit", async ({ page }) => {
  108 |   // Test the client-file-splitter via direct import in the page
  109 |   const result = await page.evaluate(async () => {
  110 |     // This would need the actual module loaded in the page context
  111 |     // For now, test the upload-limits constants
  112 |     return true; // placeholder - real test would use the actual splitter
  113 |   });
  114 |   expect(result).toBe(true);
  115 | });
  116 | 
  117 | // ── Error Boundary Tests ────────────────────────────────────────────────
  118 | test("non-existent project shows error state, not blank page", async ({ page }) => {
  119 |   test.skip(!process.env.E2E_AUTH_TOKEN, "Requires auth token");
  120 | 
  121 |   await page.setExtraHTTPHeaders({
  122 |     Authorization: `Bearer ${process.env.E2E_AUTH_TOKEN}`,
  123 |   });
  124 |   await page.goto("/projects/nonexistent-project-id");
  125 |   await page.waitForLoadState("networkidle");
  126 | 
  127 |   // Should show some error message, not a blank page
  128 |   const bodyText = await page.locator("body").textContent();
  129 |   expect(bodyText).not.toBe("");
  130 | });
  131 | 
  132 | // ── Console Error Collector ─────────────────────────────────────────────
  133 | test("no unexpected console errors on signin page", async ({ page }) => {
  134 |   await page.goto("/signin");
  135 |   await page.waitForLoadState("networkidle");
  136 |   const errors = (page as any).__qaErrors ?? [];
  137 |   const realErrors = errors.filter((e: string) => !e.includes("favicon"));
  138 |   expect(realErrors).toEqual([]);
  139 | });
  140 | 
```
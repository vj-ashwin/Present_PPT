import { expect, test } from "@playwright/test";

/**
 * Main flow: add a source, generate an outline, approve it, generate slides,
 * export. It spends real provider quota, so it only runs against a signed-in
 * session you provide:
 *
 *   1. Sign in once in a Playwright-controlled browser and save the session:
 *        npx playwright codegen --save-storage=.auth/state.json http://localhost:3000/signin
 *   2. Create an empty project and copy its id from the URL.
 *   3. E2E_STORAGE_STATE=.auth/state.json E2E_PROJECT_ID=<id> npm run test:e2e -- main-flow
 *
 * Optional: E2E_ARTICLE_URL overrides the article used as the source.
 */
const storageState = process.env.E2E_STORAGE_STATE;
const projectId = process.env.E2E_PROJECT_ID;
const articleUrl =
  process.env.E2E_ARTICLE_URL ?? "https://en.wikipedia.org/wiki/Photosynthesis";

test.skip(
  !storageState || !projectId,
  "Set E2E_STORAGE_STATE and E2E_PROJECT_ID to run the signed-in main flow.",
);
test.use({ storageState: storageState ?? undefined });
test.setTimeout(10 * 60_000);

test("source -> outline -> slides -> export", async ({ page }) => {
  await page.goto(`/projects/${projectId}`);

  // Source: add an article and wait for it to finish processing.
  await page.getByRole("button", { name: /add (your first|another) source/i }).click();
  await page.getByRole("tab", { name: /article/i }).click();
  await page.getByPlaceholder(/https?:\/\//i).first().fill(articleUrl);
  await page.getByRole("button", { name: /add article/i }).click();
  await expect(page.getByText(/chunks? embedded/i).first()).toBeVisible({
    timeout: 3 * 60_000,
  });

  // Outline: generate from the Studio pane, then approve.
  await page.getByRole("button", { name: /generate outline/i }).click();
  await page.getByRole("tab", { name: /outline/i }).click();
  const approve = page.getByRole("button", { name: /approve/i }).first();
  await expect(approve).toBeEnabled({ timeout: 3 * 60_000 });
  await approve.click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: /approve/i });
  if (await confirm.isVisible().catch(() => false)) await confirm.click();

  // Slides: generate, then export.
  await page.getByRole("button", { name: /generate slides/i }).click();
  await page.getByRole("tab", { name: /slides/i }).click();
  await expect(page.getByText(/slide 1 of/i)).toBeVisible({ timeout: 5 * 60_000 });

  const download = page.waitForEvent("download", { timeout: 2 * 60_000 });
  await page.getByRole("button", { name: /export pptx/i }).first().click();
  expect((await download).suggestedFilename()).toMatch(/\.pptx$/i);
});

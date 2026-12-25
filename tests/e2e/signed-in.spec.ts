import { expect, test, type Browser, type Page } from "@playwright/test";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

/** Run with `npm run test:e2e:signed-in`, which starts the Firebase emulators. */
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FIRESTORE = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = "demo-present-ppt";
const API_KEY = "demo-key";

test.skip(!AUTH || !FIRESTORE, "Needs the Firebase emulators.");

interface TestUser {
  uid: string;
  token: string;
  refreshToken: string;
  email: string;
}

function db() {
  const app = getApps()[0] ?? initializeApp({ projectId: PROJECT });
  return getFirestore(app);
}

async function createUser(name: string): Promise<TestUser> {
  const email = `${name}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const response = await fetch(
    `http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "test-password", returnSecureToken: true }),
    },
  );
  const body = (await response.json()) as {
    localId: string;
    idToken: string;
    refreshToken: string;
  };
  return {
    uid: body.localId,
    token: body.idToken,
    refreshToken: body.refreshToken,
    email,
  };
}

/** Opens a page that Firebase treats as already signed in. */
async function signedInPage(browser: Browser, user: TestUser): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  await context.addInitScript(
    ([key, value]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    },
    [
      `firebase:authUser:${API_KEY}:[DEFAULT]`,
      JSON.stringify({
        uid: user.uid,
        email: user.email,
        emailVerified: false,
        isAnonymous: false,
        providerData: [],
        stsTokenManager: {
          refreshToken: user.refreshToken,
          accessToken: user.token,
          expirationTime: Date.now() + 3_500_000,
        },
        createdAt: "1",
        lastLoginAt: "1",
        apiKey: API_KEY,
        appName: "[DEFAULT]",
      }),
    ] as const,
  );
  return context.newPage();
}

const citation = {
  sourceId: "source-1",
  location: { kind: "page", page: 2 },
  headingPath: ["Chapter 1"],
};

/** A project with an approved outline and a two-slide deck. */
async function seedProject(user: TestUser): Promise<string> {
  const project = db().collection(`users/${user.uid}/projects`).doc();
  const now = new Date();
  await project.set({
    title: "Emulator course",
    subject: "Biology",
    durationMinutes: 50,
    createdAt: now,
    updatedAt: now,
  });
  await project.collection("sources").doc("source-1").set({
    type: "pdf",
    name: "Chapter one",
    status: "ready",
    chunkCount: 3,
    chunksCompleted: 3,
    totalChunks: 3,
    createdAt: now,
    updatedAt: now,
  });
  const outline = {
    title: "Cells",
    approved: true,
    learningObjectives: ["Know what a cell is"],
    slides: [
      {
        id: "o1",
        order: 0,
        title: "What is a cell?",
        layoutType: "Definition",
        keyPoints: ["Smallest unit of life"],
        sourceCitations: [citation],
        estimatedMinutes: 3,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
  await project.collection("outlines").doc("active").set({ ...outline, id: "outline-1" });
  const deck = {
    deckId: "deck-1",
    outlineId: "outline-1",
    versionId: "deck-1",
    revision: 1,
    title: "Cells",
    slides: ["What is a cell?", "Cell membrane"].map((title, order) => ({
      id: `s${order + 1}`,
      order,
      layout: "Definition",
      title,
      bullets: ["First point", "Second point"],
      citations: [citation],
      estimatedMinutes: 3,
    })),
    createdAt: now,
    updatedAt: now,
  };
  await project.collection("decks").doc("active").set(deck);
  await project.collection("decks").doc("deck-1").set(deck);
  return project.id;
}

async function editTitle(page: Page, title: string) {
  const field = page.getByLabel("Slide title", { exact: true }).first();
  await field.click();
  await field.fill(title);
  await field.blur();
}

const storedTitle = async (user: TestUser, projectId: string) =>
  (await db().doc(`users/${user.uid}/projects/${projectId}/decks/active`).get()).data()
    ?.slides[0].title;

test("creates a project and shows it in the list", async ({ browser }) => {
  const page = await signedInPage(browser, await createUser("create"));
  await page.goto("/projects");
  await page.getByRole("link", { name: "New project" }).click();
  await page.getByLabel(/title/i).first().fill("Genetics course");
  await page.getByLabel(/subject/i).first().fill("Biology");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/projects\/(?!new)[^/]+$/);
  await page.goto("/projects");
  await expect(page.getByText("Genetics course").first()).toBeVisible();
});

test("shows live sources without breaking the security policy", async ({ browser }) => {
  const user = await createUser("sources");
  const projectId = await seedProject(user);
  const page = await signedInPage(browser, user);
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) violations.push(message.text());
  });

  await page.goto(`/projects/${projectId}`);
  await expect(page.getByText("Chapter one").first()).toBeVisible();
  // Only the live listener can bring this in: the page is not reloaded.
  await db().doc(`users/${user.uid}/projects/${projectId}/sources/source-1`).update({
    name: "Chapter one, revised",
  });
  await expect(page.getByText("Chapter one, revised").first()).toBeVisible();
  expect(violations).toEqual([]);
});

test("saves an edit, and a second tab is told about the conflict", async ({ browser }) => {
  const user = await createUser("edit");
  const projectId = await seedProject(user);
  const first = await signedInPage(browser, user);
  const second = await first.context().newPage();
  await first.goto(`/projects/${projectId}?tab=slides`);
  await second.goto(`/projects/${projectId}?tab=slides`);
  await expect(second.getByLabel("Slide title", { exact: true }).first()).toBeVisible();

  await editTitle(first, "From the first tab");
  await expect.poll(() => storedTitle(user, projectId)).toBe("From the first tab");

  await editTitle(second, "From the second tab");
  await expect(second.getByRole("button", { name: "Keep mine" })).toBeVisible();
  expect(await storedTitle(user, projectId)).toBe("From the first tab");

  await second.getByRole("button", { name: "Keep mine" }).click();
  await expect.poll(() => storedTitle(user, projectId)).toBe("From the second tab");
});

test("exports the deck as a PowerPoint file", async ({ browser }) => {
  const user = await createUser("export");
  const projectId = await seedProject(user);
  const page = await signedInPage(browser, user);
  await page.goto(`/projects/${projectId}?tab=slides`);
  await expect(page.getByLabel("Slide title", { exact: true }).first()).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PPTX" }).first().click();
  expect((await download).suggestedFilename()).toMatch(/\.pptx$/);
});

test("fits a phone without sideways scrolling", async ({ browser }) => {
  const user = await createUser("phone");
  const projectId = await seedProject(user);
  const page = await signedInPage(browser, user);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/projects/${projectId}?tab=slides`);
  await expect(page.getByLabel("Slide title", { exact: true }).first()).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("keeps one teacher's project away from another", async ({ browser, request }) => {
  const owner = await createUser("owner");
  const other = await createUser("other");
  const projectId = await seedProject(owner);
  const headers = { authorization: `Bearer ${other.token}` };
  for (const path of ["", "/sources", "/outline", "/slides", "/intake"]) {
    const response = await request.get(`/api/projects/${projectId}${path}`, { headers });
    expect(response.status(), path).toBe(404);
  }
  const page = await signedInPage(browser, other);
  await page.goto(`/projects/${projectId}`);
  await expect(page.getByText(/not found/i).first()).toBeVisible();
});

test("Firestore rules let owners read, and nobody write", async () => {
  const owner = await createUser("rules");
  const other = await createUser("intruder");
  const projectId = await seedProject(owner);
  const base = `http://${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/users/${owner.uid}/projects/${projectId}`;
  const call = async (path: string, user: TestUser, method = "GET") =>
    (
      await fetch(base + path, {
        method,
        headers: {
          authorization: `Bearer ${user.token}`,
          "content-type": "application/json",
        },
        body: method === "PATCH" ? JSON.stringify({ fields: {} }) : undefined,
      })
    ).status;

  expect(await call("", owner)).toBe(200);
  expect(await call("/sources/source-1", owner)).toBe(200);
  expect(await call("", other)).toBe(403);
  expect(await call("/sources/source-1", other)).toBe(403);
  expect(await call("/decks/active", owner)).toBe(403);
  expect(await call("", owner, "PATCH")).toBe(403);
  expect(await call("/sources/source-1", owner, "PATCH")).toBe(403);
});

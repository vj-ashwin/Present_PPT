You are a senior full-stack engineer. Build "Present_PPT": a web app that helps

teachers create clean, professional, exam-oriented lecture PPTs from their own

source material. The teacher stays the author; AI acts as a drafting assistant.



\## Stack

\- Next.js (App Router, TypeScript), Tailwind

\- Firebase: Auth (Google sign-in only), Firestore, Cloud Storage

\- Firestore vector search for retrieval

\- Gemini API for generation (structured JSON output) and embeddings,

&#x20; behind a thin provider interface so it can be swapped

\- PptxGenJS for .pptx export; Mermaid for diagrams

\- Deploy to Netlify; long-running jobs as background functions

\- Secrets in env vars only; never expose API keys to the client



\## Build in phases. Stop after each phase and wait for my approval.



\### Phase 1 - Auth and projects

\- Google login via Firebase Auth; protected routes

\- Create/list/delete projects (a project = one lecture deck)

\- Firestore rules: users can read/write only their own documents



\### Phase 2 - Source ingestion (adapter pattern)

Define a SourceAdapter interface returning normalized chunks:

{ text, sourceId, location (page | timestamp | url), headingPath }.

Implement:

1\. File upload (PDF, DOCX, PPTX): parse by structure (chapter > section),

&#x20;  store page numbers, chunk by section not fixed windows.

2\. YouTube link: fetch captions with timestamps. If unavailable, mark the

&#x20;  source "no transcript" and tell the user; do not fail silently.

3\. Article URL: extract main content (readability), store title + URL.

4\. Notebook link (Gemini Notebook / NotebookLM): behind a feature flag.

&#x20;  Use the Gemini Notebook API with the user's OAuth token (request scopes

&#x20;  incrementally, only when the user adds a notebook). First verify in the

&#x20;  official docs whether existing notebook sources can be read. If not

&#x20;  supported, show a clear message asking the user to upload/export the

&#x20;  sources instead. Never scrape the notebook page.

Embed chunks and store with source metadata. Show per-source status

(queued / processing / ready / failed) in the UI. Let users add, remove,

and re-process sources, and mix multiple source types in one project.



\### Phase 3 - Teacher intake (clarifying questions)

Structured intake, not free chat. Cover: subject, unit/topic, class level,

duration (derive slide count), syllabus/exam board, audience prior

knowledge, theory-first vs problem-first, derivations shown or skipped,

number of examples, exam focus (marks, frequently asked topics).

Use retrieval: if the sources support several treatments of the topic,

ask which one to follow. The AI must not assume; unanswered items are

asked, not guessed. Persist answers in the project.



\### Phase 4 - Outline approval

Generate a slide-by-slide outline (title + one-line intent + layout type).

Teacher can edit, reorder, add, delete, then approve. No slide is generated

before approval.



\### Phase 5 - Slide generation

\- Output strict JSON per slide (validate with zod), never free text.

\- Layouts (fixed set): Title, Definition, Concept+Diagram, Formula+Example,

&#x20; Comparison table, Flowchart, Summary, Exam Q\&A.

\- Enforced in code, not just in the prompt: max \~40 words per slide,

&#x20; max 5 bullets, max 8 words per bullet. Validator rejects/auto-trims.

&#x20; Long explanations go to speaker notes.

\- Generate answers ONLY from retrieved chunks. Each slide stores its source

&#x20; references (file+page, video+timestamp, or URL). Flag any content not

&#x20; traceable to a source.

\- Diagrams: generate Mermaid, render to SVG. Images: Wikimedia Commons /

&#x20; Openverse / Unsplash APIs, show 3 candidates, teacher picks; store license

&#x20; and attribution. No Google Images scraping.



\### Phase 6 - Editor

\- Slide list sidebar + live preview + form-based editing of the slide JSON

&#x20; (title, bullets, notes, layout, image, Mermaid code with live render)

\- Per-slide "regenerate with instruction" button

\- Click a slide to see its source passages

\- Autosave



\### Phase 7 - Design and export

\- 3 templates: white background, one accent colour, 1-2 fonts, left-aligned,

&#x20; generous whitespace. No gradients, animations, or emoji. Professional,

&#x20; college-professor style, never flashy.

\- Optional institution name/logo in header/footer

\- Export to .pptx with PptxGenJS (diagrams as images, notes included)



\## Constraints

\- Keep code modular: /lib/sources, /lib/retrieval, /lib/generation,

&#x20; /lib/validation, /lib/export

\- Handle errors visibly in the UI; add loading and progress states

\- Write a short README with env vars and setup steps

\- Ask me before making architectural decisions not covered here



Start with Phase 1 only.

# OpenCode Prompts (run in order, one at a time)

General rules for every prompt: be compact, do not re-explain the plan, show a diff summary only,
run `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`, **commit locally but do NOT
`git push` until I reply "approved"**.

---

## Prompt 1 - Debug production crash (ERR_REQUIRE_ESM)

```
Fix this Vercel production crash (private key was already updated, it is NOT the cause):

Error: Failed to load external module firebase-admin-<hash>/auth: Error [ERR_REQUIRE_ESM]:
require() of ES Module node_modules/jose/dist/webapi/index.js from
node_modules/jwks-rsa/src/utils.js not supported.

Diagnose first, then fix. Do not guess.

1. Diagnose (report results briefly):
   - `node -v`, `engines` in package.json, Next.js version, firebase-admin version
   - `npm ls jose jwks-rsa firebase-admin` (which jose versions exist, who needs them)
   - grep where firebase-admin is imported; confirm only server code imports it and routes using
     it have `export const runtime = "nodejs"`.
2. Fix, in this order, stopping when the production-mode test passes:
   a. Set `"engines": {"node": "22.x"}` (Node >= 22.12 can require() ESM) and tell me to set
      Node 22.x in Vercel Project Settings if it differs.
   b. `next.config.ts`: add `serverExternalPackages: ["firebase-admin"]`.
   c. If jose v6 is still resolved for jwks-rsa: add a SCOPED override so only jwks-rsa gets a
      CommonJS-compatible jose, using the version range jwks-rsa declares (likely ^4.15.x):
      `"overrides": { "jwks-rsa": { "jose": "<range from jwks-rsa package.json>" } }`
      Do not add a global jose override unless my own code does not import jose. Reinstall
      cleanly (delete node_modules + lockfile only if needed) and re-run `npm ls jose`.
   d. Last resort: replace `getAuth().verifyIdToken` with token verification via `jose`
      (ESM import) against Google's JWKS, keeping the same function signature.
3. Verify with a PRODUCTION build, not dev: `npm run build && npm start`, then call the
   auth-protected route with a real Firebase ID token and confirm no ERR_REQUIRE_ESM.
4. Check env handling: FIREBASE_PRIVATE_KEY must be used as
   `process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n")`.
5. Run typecheck, lint, test, build. Commit locally:
   "fix(deploy): resolve firebase-admin jose ERR_REQUIRE_ESM on vercel".
6. STOP. Show a short summary and wait for my approval before `git push`.
```

After approval + push: Vercel -> Settings -> General -> unpause, then test login on the live URL.

---

## Prompt 2 - Phase 9 (settings) + 9A (limits, admin file, limit disclosure)

```
Implement Phase 9 (settings) and 9A (usage limits + admin file + limit disclosure). Keep output compact.

PHASE 9 - Settings
- Gear icon in the header linking to /settings (protected route).
- Sections: Profile (name, email, sign out), Daily limits & usage (used/left for PPT, outlines,
  sources, slide regenerations; reset time midnight IST), API key (placeholder card, built in 9B),
  Delete my data (confirm dialog).
- Admins also see an "Admin" tab (today's total AI calls, PPTs, outlines, sources, per-user counts).

PHASE 9A - Limits (server-side only; never trust the client)
- `src/config/limits.ts` (single source of truth, also used by the UI text):
  DAILY_PPT_LIMIT = 1, DAILY_OUTLINE_LIMIT = 3, DAILY_SOURCE_LIMIT = 3,
  DAILY_SLIDE_REGENERATIONS = 15, DAILY_AI_CALLS_PER_USER, GLOBAL_DAILY_AI_CALL_CAP,
  plus technical limits for everyone: MAX_FILE_MB, MAX_PAGES, MAX_INPUT_TOKENS_PER_PPT.
- `src/config/admins.json`: ["ashwinvjkgi@gmail.com", "vidhiyavjv@gmail.com"]. Loader in
  `src/lib/admins.ts` with `import "server-only"`; lower-case compare; optionally merge an
  ADMIN_EMAILS env var. Admin check uses the VERIFIED Firebase ID token email with
  email_verified = true. Never import the admin list in client code.
- Who is limited: everyone who is NOT an admin and does NOT have a valid saved own API key (9B).
  Admins and own-key users have NO caps (no daily limits, no global cap); still record usage.
- Usage doc `usage/{uid}_{YYYY-MM-DD}` (Asia/Kolkata date):
  { pptCount, outlineCount, sourceCount, regenCount, aiCalls }, plus
  `usage_global/{YYYY-MM-DD}` { aiCalls }.
- Counting rules, each done in a Firestore transaction (concurrent requests cannot both pass):
  - PPT: reserve when deck generation starts; refund if it fails before producing a deck.
  - Outline: count each AI outline generation (including regenerate outline); manual edits are free.
  - Source: count when a source is added (file, YouTube, article, notebook); refund if ingestion
    fails; deleting a source does not refund.
  - Slide regeneration: count against DAILY_SLIDE_REGENERATIONS.
- All model calls go through one wrapper `callModel()` that enforces the per-user and global
  AI-call caps for limited users. On 429: exponential backoff (max 3), then a friendly
  "capacity reached, try later or add your own API key" error.
- Firestore rules: clients may read their own usage doc, never write it.

DISCLOSURE - users must see limits BEFORE they start
- First-login "Before you start" screen: lists the daily limits (1 PPT, 3 outlines, 3 sources),
  reset time, and "No limits if you add your own Gemini/NVIDIA key". User must acknowledge once;
  store `limitsAcknowledgedAt` on the user doc and block the app until acknowledged.
- Persistent usage chip in the header: remaining PPT / outlines / sources.
- Before each limited action show the remaining count; PPT generation needs a confirm dialog
  ("This uses your 1 PPT for today").
- When a limit is hit: name the limit, the reset time, and offer the own-key option.
- Mention the limits on the landing/login page too.
- All limit wording is generated from `limits.ts`, never hard-coded.

TESTS: 2nd PPT blocked, 4th outline blocked, 4th source blocked, refunds work, admin and own-key
bypass, concurrent requests, IST rollover, UI text matches limits.ts.
Ask before adding Firebase App Check; if I say yes, wire reCAPTCHA-based App Check on API routes.

Run typecheck, lint, test, build. Commit locally. STOP and wait for my approval before git push.
```

---

## Prompt 3 - Phase 9B: Own-key gateway (stored encrypted server-side)

```
Implement Phase 9B: users can use their own Gemini or NVIDIA API key. Keep output compact.

PROVIDERS
- `ModelProvider` interface (generateJson, embed) with GeminiProvider and NvidiaProvider
  (NVIDIA NIM, OpenAI-compatible endpoint https://integrate.api.nvidia.com/v1; keys start "nvapi-").
  Verify current API details in the official docs before coding.
- Structured output validated with zod; on invalid JSON retry once, then fail clearly.
- IMPORTANT: embeddings differ per provider/model. Store `embeddingModel` on every chunk and
  project; never mix models in one project's index. If the user changes provider, ask me whether
  to lock the provider per project or offer a "re-index sources" action, before building it.

KEY STORAGE (decided: encrypted, server-side, persists across logins and devices)
- Encrypt with AES-256-GCM using KEY_ENCRYPTION_SECRET (env, 32 bytes); store ciphertext, IV, auth
  tag and a `keyVersion` (so the secret can be rotated) in `users/{uid}/private/apiKeys`.
  Firestore rules deny ALL client access to that path; only server code (Admin SDK) touches it.
- Decrypt only inside server code at request time. Never log keys, never return a key to the
  browser; UI shows only the last 4 characters.
- "Test key" button does a cheap call and shows valid/invalid before saving. Remove-key button.
- Detect 401/403 mid-generation: stop cleanly and ask the user to update the key.
- If the key is removed or invalid, the user falls back to the daily limits from 9A.

SETTINGS UI (inside the API key card)
- Provider select (Gemini / NVIDIA), masked key input, Test, Save, Remove, status badge
  ("Own key active - no daily limits").
- Collapsible step-by-step guides (verify current steps/URLs before writing them):
  Gemini: open aistudio.google.com/apikey, sign in, Create API key, copy it, paste here, Test, Save.
  NVIDIA: open build.nvidia.com, sign in/create account, choose a model, Get API Key, copy the
  nvapi-... key, paste here, Test, Save.
- Notice: "Your key is stored encrypted on our server and used only to run your requests. You can
  remove it anytime. Free-tier keys may let the provider use your content for product improvement;
  check the provider's terms."
- Also show this option on the limits screens ("No limits with your own key").

LIMIT BEHAVIOUR
- Valid own key => fully uncapped (no PPT/outline/source/regeneration limits, no global cap).
- Technical limits (file size, pages, request timeouts) still apply to everyone.

TESTS: encryption round-trip and key rotation, key never present in any API response or log,
rules deny client reads, provider switch handling, invalid-key flow, uncapped behaviour,
fallback to limits after key removal.
Run typecheck, lint, test, build. Commit locally. STOP and wait for my approval before git push.
```
## Prompt - Phase 9C: Appearance (Light / Dark / System)

Read `AGENTS.md`, `Plan.md` and `Prompt.md` first. Verify we are on the `phase-9` branch. Do NOT touch
`main`, `Plan.md` or `Prompt.md`. Keep output compact. Implement Phase 9C:

1. Theme engine (`app/layout.tsx`, `app/globals.css`, `lib/theme/theme-provider.tsx`)
   - Modes: "light", "dark", "system". Default when nothing stored: "system".
   - Persist in `localStorage` key `present_ppt_theme`. Wrap all storage access in try/catch and
     validate the value; unknown values fall back to "system".
   - Add a tiny blocking inline script in `<head>` that resolves the theme before first paint and sets
     `data-theme` ("light" or "dark") and `color-scheme` on `<html>`; add `suppressHydrationWarning`
     on `<html>`. No white flash on reload.
   - Listen to `window.matchMedia("(prefers-color-scheme: dark)")` live, only while mode is "system".
   - Update `<meta name="theme-color">` to match the resolved theme.
   - Pure helper `resolveTheme(mode, systemPrefersDark)` so it is unit-testable.
   - No new dependencies.
2. Semantic tokens
   - Define tokens in `globals.css` (background, surface, border, text, muted text, accent, danger,
     success, focus ring) with light and dark values; migrate components from hard-coded colors to tokens.
   - If Tailwind v4 is used, configure the dark variant to follow the `data-theme` attribute.
   - Audit and theme: app shell/headers, /dashboard, /settings, /signin, 3-pane workspace (sources
     panel, tabs, intake form, outline history, studio panel), modals/dialogs, inputs, selects, cards,
     status badges (e.g. "Outline approved", "Active"), error banners (e.g. failed-request box),
     toasts, scrollbars and public pages. Check text and control contrast for WCAG AA and keep a
     visible focus ring.
3. Slide Canvas Isolation
   - The slide preview canvas, slide thumbnails, Mermaid diagram rendering and the .pptx / image export
     must stay styled only by the deck's own slide theme and never change with app theme.
   - If any export captures the DOM, force the light/slide-theme scope during capture. Export code must
     not read app UI tokens.
4. Settings Appearance card (`app/settings/page.tsx`)
   - Add an "Appearance" section with three selectable options: Light, Dark, System.
   - System shows the resolved OS theme, e.g. "System (currently Dark)", and is selected by default.
   - Use radio-group semantics, keyboard navigation and an immediate apply on selection.
5. Cross-device sync
   - When signed in, also save the choice to `users/{uid}.preferences.theme` through the existing
     server/user-doc pattern, and on login apply the saved value if it differs from local.
   - Update Firestore rules so users can read/write only their own `preferences`. Signed-out users use
     localStorage only.
6. Tests (`tests/unit/phase9c-theme.test.ts`)
   - Default resolves to "system"; system follows OS value; light/dark persist; corrupt or missing
     storage falls back to "system"; OS change updates only when mode is "system"; slide canvas
     styles are identical in light and dark; profile sync applies after login.
7. Verify and commit
   - Run `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`.
   - Production check: with the OS in dark and light, reload /settings and the workspace and confirm no
     flash; confirm an exported .pptx and a slide preview look identical in both modes.
   - Commit locally: `feat(phase-9c): add Appearance settings (Light, Dark, System default)`.
   - STOP. Show a short summary and wait for my approval, then push ONLY to `origin phase-9`.

## Prompt - Phase 9D: Separate API key pools (admin vs public)

Read AGENTS.md, Plan.md and Prompt.md first. Check the branch with `git branch`; never touch main,
Plan.md or Prompt.md. Keep output compact. Implement Phase 9D:

1. Pool resolution (`lib/generation/key-pools.ts`, server-only)
   - `resolveKeySource(user)` returns one of: own key (valid saved user key), admin pool, public pool.
     Admin = verified Firebase ID token email in the admins file with email_verified = true.
   - Env vars: GEMINI_API_KEY_ADMIN, NVIDIA_API_KEY_ADMIN, GEMINI_API_KEY_PUBLIC, NVIDIA_API_KEY_PUBLIC.
     Legacy GEMINI_API_KEY / NVIDIA_API_KEY act as the PUBLIC pool; admins use them only while admin
     vars are missing, with a one-time warning log.
   - Pools never fall back to each other. Own-key users never use pool keys.
   - Refuse to enable a pool when the admin and public key values are identical (log a clear error).
2. Wire into the generation layer
   - Provider calls (text generation, embeddings, query embeddings, visuals, key-test script) receive
     the resolved key source; keep the existing retry/fallback chain but only inside that source's keys.
   - Free-limit checks (9A) still run before any provider call; pool keys are only touched after a
     successful reservation or for admins.
3. Usage and monitoring
   - Count AI calls per pool: `usage_global/{date}_{pool}` with per-pool caps in limits config.
     Errors or quota exhaustion in one pool must not change the other pool's state.
   - Admin tab: per-pool calls today, last error time/code; never show keys.
   - Structured logs include `pool` = admin | public | own, never key material.
4. Tooling and docs
   - `npm run check:models` tests each configured pool separately and prints OK/FAIL per pool.
   - Update `.env.example` and README: explain the four variables, that Gemini limits apply per
     Google Cloud project (create the admin key in a separate project), that the NVIDIA admin key
     should come from a separate account, and how to set them in Vercel per environment.
5. Tests
   - Admin uses admin pool; normal user uses public pool; own-key user uses only own key.
   - Simulated 429/503 on the public pool does not change admin behavior or counters.
   - Pools never cross-fall-back; identical keys are rejected; legacy fallback warns once.
   - Non-admin with a spoofed client flag or unverified email never gets the admin pool.
6. Run typecheck, lint, test, build. Commit locally:
   "feat(phase-9d): add separate admin and public API key pools".
   STOP, summarize, and wait for my approval before pushing.

## Prompt - Phase 9E: SerpApi image search + in-browser PPT Editor

Read AGENTS.md, Plan.md and Prompt.md first. Check the branch; keep output compact. Do not start until
9D is approved.

1. Workspace tabs: 1. Intake, 2. Outline, 3. PPT Draft, 4. PPT Editor (locked until the draft exists).
2. SerpApi Google Images search (server-only key SERPAPI_API_KEY) behind the visuals provider
   interface. No scraping. Imports go through the safe image import route (SSRF checks, Storage,
   attribution, "verify reuse rights" label). Separate per-user daily cap and cache; visible errors.
3. PPT Editor: edit text, bullets, layout, image and diagram in the page, undo/redo, autosave,
   citation inspection, and Export PPTX from the same tab. Preview and export share one layout
   engine so they match.
4. Site icon: add the project icon via `app/icon.png` (or `icon.svg`) and `app/apple-icon.png` so the
   browser tab and title bar show it; legible at 16x16, one accent colour, same mark in the header.
   Check it in Edge and Chrome.
5. Tests: search provider mock, cap enforcement, import safety, editor state, export parity.
6. Run typecheck, lint, test, build. Commit locally: "feat(phase-9e): add image search and PPT editor".
   STOP and wait for my approval before pushing.

## Prompt - Phase 9F: UI/PPTX Polish & Import Theme Fix

Read AGENTS.md and Plan.md "Phase 9F" (9F.1-9F.4) first. Do not start until 9E is approved. Work on
a feature branch; keep output compact. Do not add dependencies without asking.

1. **Import Theme fix** (`lib/design/pptx-theme.ts`, `components/workspace/slides-tab.tsx`,
   `components/workspace/slide-preview.tsx`):
   - Find the theme through `ppt/presentation.xml` → first slide master → `slideMaster1.xml.rels` →
     theme. Do not pick the theme by sorted file name.
   - When the scheme is the stock Office scheme, get the colours from the actual slides: the
     `p:bg` fill in slide 1, then its layout, then the master; the most common large-shape
     `srgbClr` fills; the title run colour; and `a:latin` typefaces in slides 1-5. Infer
     `headerStyle` (bar/side/rule) from thin edge rectangles.
   - Name the theme after the file unless `<a:theme name>` is not "Office Theme".
   - If no custom colours are found, show a visible warning and do not apply the theme.
   - Show swatches and font names before applying, with Apply / Cancel buttons. Put the
     error/notice next to the theme controls.
   - Remove `theme.name` from the preview footer, or add the same footer to the export.
   - Add `tests/unit/pptx-theme.test.ts` (jsdom environment for this file). Cover: round-trip of
     a deck exported by `buildPptxBuffer` in each built-in theme (colour ΔE ≤ 5, font names
     match), stock Office warning, theme10 vs theme2 relationship lookup, corrupt zip, and no theme.
2. **PPTX export** (`lib/export/pptx.ts`, `lib/design/slide-themes.ts`):
   - Normalise every colour without `#` (lines ~394, 408, 522, 532).
   - Use the single font `Consolas` for equations.
   - Fix the breadcrumb/title overlap (title y 0.80, h 0.60; rule y 1.45).
   - Give tables a dynamic `rowH`, a 12-14 pt font and a continuation slide when they overflow.
   - Replace the failed-image placeholder with a full-width text reflow plus an export warning.
   - Add a slide master per theme with a title placeholder and slide number.
   - Apply the `fitFontSize` estimate to titles, subtitles, callouts and cover cards (14 pt
     minimum for body text).
   - Derive the border colour from the theme.
   - Use a fixed grid for the cover slide.
   - Agenda items: text colour, normal weight, accent number chip.
   - Reserve space for the equation before sizing cards and visuals.
   - Show source titles in speaker-note citations.
   - Rasterise Mermaid diagrams at 2×.
   - Add attribution under images.
   - Move the shared layout geometry into one module used by both preview and export.
3. **Web UI** (`app/globals.css`, `components/workspace/*`, `components/ui/*`, `app/**/page.tsx`):
   - Add semantic colour tokens and cover the missing dark-mode classes (blue-100/200/300,
     amber-100, red-100/300, emerald-200, emerald-50/100 text). Remove the white text that
     `.bg-blue-700` forces.
   - Shared `<Alert>`, `<Button>` (primary/secondary/ghost/destructive) and status-chip components.
   - Type and spacing scale per Plan 9F.2 #5.
   - Wider theme select with swatches, plus a focusable Import button.
   - Minimum editor width, right pane collapses automatically below 1280px, sticky mobile pane
     switcher.
   - Slide list: selected outline and ↑/↓ keyboard navigation.
   - Empty and locked states get action buttons.
   - Splitters get `role="separator"` and keyboard resize.
   - Respect `prefers-reduced-motion`.
   - Confirmation modals with focus trap.
   - Label contrast of at least 4.5:1.
   - Keep the AGENTS.md §6 design language: no gradients, emoji or decorative animation.
4. **Verify:**
   - `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`.
   - Playwright: screenshot `/`, `/signin`, `/dashboard`, `/settings` and `/projects/[id]` (Intake,
     Outline, Slides; panes open and closed) in Light, Dark and System at 375, 768, 1280 and
     1920px. Import a .pptx exported by this app and check that the theme is applied in the
     preview and survives a reload. Import a stock Office .pptx and check the warning.
   - Manual: export a deck covering every layout, long text, a 7-row table, an image, a failed
     image, a Mermaid diagram and an equation. Open it in PowerPoint and check: no repair prompt,
     no overlaps or overflow, the title shows in Outline view, and it matches the preview.
5. Commit locally: "Phase 9F completed" only after my approval. STOP, summarise, and wait for my
   approval before pushing.


## Prompt - Phase 11: Admin panel (users, usage, logs, controls)

Run only after Phase 10 is tested, approved and pushed. Branch: `phase-11` (never `main`).
Read the "Phase 11 - Admin panel" section of Plan.md first; it is the detailed spec.

Implement Phase 11 in three steps. Stop after each step, summarise, and wait for my approval.

STEP 11A - Data, logging and enforcement (no UI yet)
1. Server-only collections: `admin_users/{uid}` (status, block reason/until, limit overrides,
   own-key-only flag, running totals, lastActiveAt), `activity_logs/{id}` (uid, event, outcome, tier,
   provider, model, durationMs, errorCode, projectId, createdAt, expiresAt) and `admin_audit/{id}`,
   plus `admin_settings/global` (logRetentionDays, default 30). `expiresAt` = createdAt +
   logRetentionDays at write time. Add Firestore rules that deny all client access to them, with tests.
2. Log one event per user action outcome (sign-in, source added/failed/removed, outline, deck,
   regenerate, export, quota blocked, provider failure, key-tier switch). Never log content,
   prompts, tokens or keys; reuse the existing redaction.
3. Update `admin_users/{uid}` totals inside the existing quota transaction (no extra reads).
4. `assertUserAllowed(uid, action)`: runs before quota reservation and before any provider call in
   every AI and ingestion route; ~30 s cache. Export, viewing and manual editing stay allowed for
   blocked users (they make no AI call). Blocked users get
   `{ code: "USER_BLOCKED", message, retryable: false }`. Per-user limit overrides plug into
   `reserveQuota`; "own key only" removes T1-T3 from the Phase 10 cascade for that user.
5. Tests: blocked, temporary block (active/expired), own-key-only, custom limits, log redaction.

STEP 11B - Read-only admin panel
1. `/admin` page and an "Admin" navbar link shown only when the server reports a verified admin.
   Every `/api/admin/*` route re-verifies (ID token, email_verified, admin list) and returns 404 to
   anyone else.
2. Tabs: Overview (today's totals, failures, key-tier status moved here from Settings), Users
   (paginated 25 per page, search by email, filter by role/status, sort by usage), User detail drawer
   (30-day usage, overrides, block state, has-own-key yes/no, project titles with per-project counts,
   recent events),
   Logs (filters: user, event, outcome, date), Audit.
3. Metadata, project titles and counts only: no document text, prompts, slide content or API keys.
   Update the privacy policy text to say admins can see project titles and usage.
4. Loading, empty, error and success states; design language from AGENTS.md section 6.

STEP 11C - Controls
1. Per user: block AI usage, temporary block (1 h / 1 day / 7 days / custom), suspend account
   (Firebase Auth disabled + revoke tokens), sign out everywhere, custom daily limits, own-key-only,
   grant extra credits for today, reset today's usage, remove saved API key, delete user data,
   remove user (data + Auth account).
2. Global: pause free generation, runtime free limits, global daily cap, maintenance banner,
   clear a key-tier cooldown, email/domain denylist, log retention (7 / 30 / 90 / custom days,
   default 30) with an "apply to existing logs" action.
3. Every control: reason required, `admin_audit` entry with before/after, clear message to the
   affected user. Destructive actions use the existing ConfirmDialog with type-the-email
   confirmation and run as resumable batches. Refuse actions on self or another admin.
4. Tests for every `/api/admin/*` route (admin allowed, non-admin 404, unverified 404), self/admin
   protection, audit entries, and that delete removes every subcollection including `embeddings`.

FOR EVERY STEP
- No new dependencies without asking. Spark plan: paginate, use summary docs, one log write per
  action, admin-set retention enforced via TTL or one daily Vercel cron (ask before adding the cron).
- Run typecheck, lint, test and build. Update README (admin collections, retention, env).
- Commit locally as "Phase 11 completed" only after my approval of step 11C; STOP and wait for my
  approval before pushing.

Phase 12A: Public site foundation (legal pages, guides, SEO, ads.txt)

Run only after Phase 11 is approved and pushed, and after the custom domain is connected.

Implement Phase 12A: a public, crawlable content layer for Google AdSense eligibility.
Do NOT add any ad code in this phase. Keep output compact.

RULES (AdSense policy): no ads or ad scripts on /signin, /settings, /projects/*, admin, modals,
or loading/export screens. Public pages only, and only content-rich ones.

1. Public route group (no auth required, server-rendered, crawlable):
   - `/about`, `/contact` (real contact email from env CONTACT_EMAIL), `/privacy-policy`, `/terms`.
   - Create privacy/terms page TEMPLATES with clearly marked placeholders for me to review. The
     privacy policy must cover: Google sign-in/Firebase data, uploaded material and prompts sent to
     Gemini/NVIDIA or the user's own key, encrypted API key storage and deletion, daily usage limits,
     cookies and Google advertising (AdSense) with personalised ads, how to delete my data, contact.
     Add a visible note in the file: "Review with a professional before publishing".
   - Footer with these links on the landing page and public pages.
2. Guides: MDX content system at `content/guides/*.mdx` with frontmatter
   `{ title, description, date, reviewed: boolean }`. Routes `/guides` (list) and `/guides/[slug]`.
   - Only `reviewed: true` guides are listed, routed, put in the sitemap, or eligible for ads.
   - Create 2 SAMPLE files with `reviewed: false` and "WRITE ME" outlines only (no fake long
     content). I will write the real guides myself.
   - Build a small word-count helper; a guide under 600 words is not ad-eligible.
3. Gallery: `/gallery` + `/gallery/[slug]` reading curated sample decks from `content/gallery/*.json`
   (my own decks only; never read user projects). Same `reviewed` rule.
4. SEO: `app/sitemap.ts` (public reviewed pages only), `app/robots.ts` (allow public pages and
   Google crawlers; disallow /projects, /settings, /api, /admin), metadata + canonical URLs +
   Open Graph on public pages, `noindex` on app routes.
5. `public/ads.txt` with a placeholder line
   `google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0` and a TODO comment file note in the
   README telling me to replace XXXXXXXXXXXXXXXX with my publisher id.
6. AdSense site verification: add support for a `NEXT_PUBLIC_ADSENSE_ACCOUNT` env var that renders
   `<meta name="google-adsense-account" content="...">` on public pages only (NOT the ad script).
7. Tests: unreviewed guides are hidden everywhere, sitemap contents, robots rules, no ad script or
   verification meta on app routes.
8. Run typecheck, lint, test, build. Commit locally:
   "feat(public): add legal pages, guides, sitemap, robots and ads.txt scaffolding".
   STOP and wait for my approval before `git push`.
Prompt 5 - Phase 12C: AdSlot, consent and role-aware ad rules

Run after you have written the guides, set up Google's Privacy & messaging (consent) in your AdSense account, and want to submit.

Implement Phase 12C: policy-safe ad placement. Keep output compact.

CONFIG: `src/config/ads.ts` with ADS_ALLOWED_ROUTE_PATTERNS = ["/guides/*", "/gallery/*"],
MIN_WORDS_FOR_ADS = 600, slot ids from env. Env vars: NEXT_PUBLIC_ADSENSE_CLIENT_ID,
NEXT_PUBLIC_ADS_ENABLED (default false), NEXT_PUBLIC_ADSENSE_SLOT_* .

LOGIC: pure, unit-tested `shouldShowAds({ pathname, isAdmin, hasOwnKey, isProduction,
consentReady, pageReviewed, wordCount, adsEnabled, clientIdSet })`. Ads show ONLY if the route is in
the allowlist, the page is reviewed and long enough, the user is not an admin, the user has no
own API key, the build is production, ads are enabled, and consent state is resolved.
Never on /, /about, /contact, /privacy-policy, /terms, /signin, /settings, /projects/*, admin,
modals, generation/export wait screens.

COMPONENT: `<AdSlot slot="..." />`:
- Renders NOTHING when shouldShowAds is false (no empty box).
- Loads the AdSense script lazily, only on pages that render an AdSlot (not in the root layout).
- Fixed min-height to avoid layout shift; small label exactly "Advertisement".
- No auto-refresh, no pop-ups, no overlays, no floating boxes; not near buttons/navigation.
- Use manual ad units only; make sure Auto ads are not enabled for app routes (note this for me).

CONSENT: integrate Google's Privacy & messaging CMP (certified, TCF-compatible) for EEA/UK/CH users:
load its message script only where ads can show, and do not request ads until consent state is
resolved. Document in the README exactly which steps I must do in the AdSense dashboard.

PLACEMENT: add at most 1-2 AdSlots inside guide/gallery pages, between content sections, clearly
separated from content and navigation.

SAFETY: dev/preview builds never load ad scripts; add a README note: never click my own ads.
Tests: shouldShowAds matrix (every route class x admin/own-key/guest x reviewed/word count x consent),
AdSlot renders nothing when disabled, script not present on app routes.
Run typecheck, lint, test, build. Commit locally:
"feat(ads): add role-aware AdSlot, consent handling and ad route rules".
STOP and wait for my approval before `git push`.

After the push: set NEXT_PUBLIC_ADS_ENABLED=false first, apply for AdSense, and enable it only after approval.
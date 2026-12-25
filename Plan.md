NotebookLM links: A shared notebook link only opens a web page, and the content can't be fetched from it. Google has since opened a route. NotebookLM has reportedly been rebranded Gemini Notebook, and it now has a REST API and MCP server in early public preview. That API creates notebooks and adds sources (web pages, YouTube, text, files). The docs I read don't confirm that it can read the sources of an existing notebook back out, so verify that first. The preview also works only with personal Google accounts, not Workspace, which may exclude college accounts. So build it this way:



The notebook link/ID goes through an adapter that tries the API.

If the API can't read it, the UI says "export or upload the sources directly" instead of failing silently.

Everything else (PDF, YouTube, article) works without it, so the app never depends on that one integration.

Plan



Stack (one backend, minimal moving parts)



Next.js frontend, hosted on Netlify

Firebase Auth (Google sign-in), Firestore (data and vector search), Cloud Storage (uploads)

Gemini for structured slide JSON and embeddings (swappable)

PptxGenJS for .pptx export, Mermaid for diagrams

Long jobs (parsing, embedding) run as Netlify background functions or Cloud Functions, because normal serverless timeouts are too short.

### NotebookLM-Style Unified Project Workspace (approved UI architecture)

The project page at `/projects/[projectId]` is a single responsive 3-pane workspace:

1. **Left Pane (Sources, collapsible):** Upload/add PDF, DOCX, PPTX, YouTube, and Article sources with real-time `chunksCompleted / totalChunks` and time-remaining progress. View status badges, delete/re-process sources without leaving the page.

2. **Center Pane (Workspace Tabs — Intake | Outline | Slides):** Switch between Teacher Intake + Gap Questions, Outline Approval, and Slide Editor in place. Legacy `/projects/[projectId]/intake` redirects to `/projects/[projectId]?tab=intake` for backwards compatibility. The `Slides` tab remains locked until the outline is approved.

3. **Right Pane (Studio & History, collapsible):** Generation triggers (Detect Gaps, Generate Outline, Generate Slides, Export PPTX) plus a versioned **History** feed of generated outlines and slide decks stored under `users/{uid}/projects/{projectId}/outlines` (and `decks` in later phases) so teachers can inspect or restore prior versions.

Mobile uses a top-mounted pane switcher; desktop shows all three panes side-by-side with resizable splitters.

Source adapters (all produce the same output: text chunks with metadata)



Source	How

PDF/DOCX/PPTX	Parse by structure (chapter → section), keep page numbers

YouTube link	Fetch captions and keep timestamps. If none exist, show "no transcript available"

Article URL	Readability-style extraction, keeping the title and URL for citation

Notebook link	Gemini Notebook API via the user's OAuth, with a fallback message



Data model: users/{uid}/projects/{pid} holds sources, chunks (text, embedding, source ref, page or timestamp), intake, outline, and slides.



Phases



Auth, projects, Firestore security rules (each user sees only their own data)

Source ingestion for PDF, YouTube, and article, plus embedding

Retrieval and the clarifying-questions intake

Outline with an approval screen

Slide JSON generation with enforced limits and a validator

Editor with live preview, "regenerate this slide", and source citation per slide

.pptx export

Notebook-link adapter, kept last because it is the riskiest









Here's a brainstorm to build on.



\## Core positioning

Gamma optimizes for flashy, fast, hands-off. Yours is the opposite: \*\*teacher-in-control, exam-oriented, sober\*\*. That contrast is your pitch: "AI drafts like a teaching assistant; the teacher stays the author."



\## 1. The clarifying-questions agent (your biggest differentiator)

Make this a structured \*\*intake stage\*\* rather than a free-form chat:

\- \*\*Context:\*\* subject, unit/chapter, class level, duration (a 50-minute lecture is about 15-20 slides), exam board or university syllabus

\- \*\*Audience:\*\* prior knowledge, weak areas, language

\- \*\*Style:\*\* how many examples, derivations shown or skipped, and whether the teacher prefers theory-first or problem-first

\- \*\*Exam focus:\*\* marks weightage, previous-year questions, which topics are "frequently asked"

\- \*\*Gap detection:\*\* when the book chapter has several possible treatments, the agent asks which one to follow instead of picking one



Then a \*\*review checkpoint\*\*: the agent shows the slide-by-slide outline (titles plus one-line intent) and the teacher approves or edits it \*before\* any slide is generated. This single step prevents most "AI assumed wrong" problems.



\## 2. Content pipeline

1\. \*\*Upload:\*\* PDF/DOCX/PPT of books and notes

2\. \*\*Parse:\*\* use layout-aware parsing (headings, figures, tables, equations). Scanned books need OCR. Equations are where most pipelines break, so test early.

3\. \*\*Chunk by structure\*\* (chapter → section → subsection), not fixed token windows, and store page numbers as metadata

4\. \*\*Embed and retrieve\*\* per slide topic (a vector DB like pgvector, Qdrant, or Chroma)

5\. \*\*Generate with citations\*\*, so every slide can say "Source: Book X, p. 142". Teachers will trust this a lot.

6\. \*\*Outline → slide JSON → render.\*\* The LLM outputs a structured JSON schema, never free-form text.



\## 3. "Content-less" slides: enforce it in code

Don't just prompt the AI to be concise. \*\*Constrain it:\*\*

\- Max words per slide (say 40), max 4-5 bullets, max 8 words per bullet

\- A fixed set of slide layouts: Title, Concept + Diagram, Definition, Formula + Example, Comparison table, Flowchart, Summary, "Exam Q\&A"

\- A validator that rejects or auto-trims anything over the limits

\- Long explanations go to \*\*speaker notes\*\*, which is also where the teacher's talking points live



\## 4. Diagrams and images

\- \*\*Diagrams should be generated, not searched.\*\* Have the LLM output Mermaid or Graphviz, or structured JSON rendered to clean SVG. This gives flowcharts, block diagrams, and state machines that are editable and crisp. Searched images often mismatch the exact concept.

\- \*\*Stock images:\*\* use Wikimedia Commons, Openverse, Unsplash, and Pexels APIs. Store the license and attribution with each image.

\- \*\*Skip Google Images scraping.\*\* Copyright and ToS problems, plus teachers sharing slides publicly could create real trouble. Google's Custom Search API with a usage-rights filter is the safer route.

\- \*\*Extract figures from the uploaded book\*\*, but with a "teacher owns this material" confirmation.

\- \*\*Show 3 image candidates per slot\*\* and let the teacher pick, rather than auto-inserting.



\## 5. Professional look (anti-Gamma)

\- 3-4 templates only: white background, one accent color, one or two fonts, left-aligned, generous whitespace

\- No gradients, no animations, no emoji, no decorative stock photos. Diagrams only where they teach something.

\- Include "institution mode": upload a college logo and header/footer, set the department name

\- Let teachers upload their \*\*own existing PPT as a style template\*\*. This makes output look "made by me."



\## 6. Online editor

Options, from least to most work:

\- \*\*Edit the slide JSON\*\* through a form-plus-live-preview UI (easiest, most reliable, fits your constrained layouts well)

\- \*\*Canvas editor\*\* (Fabric.js, Konva, or Polotno) for drag-and-drop

\- \*\*Export to real .pptx\*\* with PptxGenJS or python-pptx, so teachers can finish in PowerPoint if they want



Since your layouts are fixed, the JSON-based editor with per-slide "regenerate this slide with instruction" is the smart MVP path.



\## 7. Student-exam-focused features

\- Auto "Key Formulas" and "Definitions to Remember" slides

\- "Frequently asked in exams" tags and a last slide of likely questions with model answers

\- A one-page \*\*revision summary\*\* exported alongside the PPT

\- A mark-weightage hint per topic ("5-mark question: explain with diagram")

\- Optional student-facing export: PDF handout or flashcards from the same content



\## 8. Risks to plan for

\- \*\*Hallucination:\*\* retrieval-only mode ("answer only from uploaded material") plus citations, with a visible flag when the AI adds anything not in the books

\- \*\*Book copyright:\*\* users upload their own copies, and you should store them privately per user

\- \*\*Equation and diagram parsing quality:\*\* this will be your hardest technical problem

\- \*\*Cost:\*\* embedding a whole book is cheap, but generation cost per deck needs a cap

\- \*\*Teacher trust:\*\* one wrong formula in a slide ends adoption, so make verification easy (click a slide → see the source page)



\## 9. Suggested MVP (scope tightly)

1\. Upload one PDF (text-based only) → parse → vectorize

2\. Teacher enters topic + duration

3\. Agent asks 5-8 clarifying questions

4\. Outline approval screen

5\. Generate slides using 5 layouts, Mermaid diagrams, and Wikimedia images

6\. Basic JSON-form editor with live preview

7\. Export .pptx



Leave templates, institution branding, exam-prediction, and OCR for v2.



\## 10. Names and tech-stack starting point

\- Stack idea: Next.js frontend, FastAPI or Node backend, Postgres + pgvector, an LLM with structured JSON output, PptxGenJS for export

\- Working names: \*Present_PPT\*, \*ProfDeck\*, \*LectureKit\*, \*ClassDeck\*





# Plan: Production Fix + Phase 9 (Settings, Usage Limits, BYOK)

Hosting: Vercel | Auth/DB: Firebase | AI: Gemini free tier (+ optional user keys)

## Decisions (final)
1. **Own API key is stored encrypted on the server (Firestore)**, so users never re-enter it; it works on every login/device.
2. **Users with their own key are fully uncapped** (their key, their quota). Admins are uncapped too.
3. **Daily limits for everyone else (no own key): 1 PPT + 3 outlines + 3 sources per day** (IST, resets midnight).
4. **Limits are shown to the user BEFORE they start** (see "Disclosure").

## Order of work
1. **Phase 8.5 - Fix production crash** (ERR_REQUIRE_ESM). Commit locally; **push only after approval**.
2. **Phase 9 - Settings page + icon.**
3. **Phase 9A - Usage limits + admin file.**
4. **Phase 9B - Own-key gateway** (Gemini / NVIDIA).

## 8.5 Root cause (the private key is NOT the problem)
`firebase-admin/auth -> jwks-rsa` calls `require("jose")`; the installed `jose` is ESM-only (v6, `dist/webapi`) and the serverless Node runtime cannot `require()` ESM.
- Check Node on Vercel (Node >= 22.12 can `require()` ESM).
- Externalize `firebase-admin` (`serverExternalPackages`).
- Scoped override so only `jwks-rsa` gets a CommonJS-compatible `jose` (global override can break your own code).
- Test with `npm run build && npm start` (dev will not reproduce it).
- Next likely failure: private key newlines, use `.replace(/\\n/g, "\n")`.

## 9 Settings page
- Gear icon in header -> `/settings`
- Sections: Profile, **Daily limits & usage** (used/left for PPT, outlines, sources; reset time), API key (9B), Delete my data.
- Admins see an extra "Admin" tab (usage overview).

## 9A Limits
| Action | Daily limit (no own key) | Counts when |
|---|---|---|
| Generate PPT | 1 | deck generation starts; refunded if it fails |
| Generate outline | 3 | each AI outline generation (manual edits are free) |
| Add source | 3 | a source is added (file, YouTube, article, notebook); refunded if ingestion fails; deleting does not refund |

- Also a configurable `DAILY_SLIDE_REGENERATIONS` (default 15) for "regenerate this slide", since each one costs AI calls. Change or remove it in `limits.ts`.
- Safety net for non-own-key users: per-user AI-call cap and a **global daily AI-call cap** (circuit breaker). When hit: "Daily capacity reached, try tomorrow or add your own key."
- **Own-key users and admins: no limits, no global cap.** Usage is still recorded for display.
- Enforced **server-side only**, Firestore transaction on `usage/{uid}_{YYYY-MM-DD}` (IST): `{ pptCount, outlineCount, sourceCount, regenCount, aiCalls }`.
- Technical limits (max file size, pages, Vercel timeouts) apply to everyone: they protect your server, not your quota.
- Admin list: `src/config/admins.json` (server-only), edit in VS Code, redeploy. Initial: ashwinvjkgi@gmail.com, vidhiyavjv@gmail.com

## Disclosure (limits shown before users start)
- **First-login "Before you start" screen:** lists the daily limits, the reset time, and "Want no limits? Add your own Gemini/NVIDIA key". Must be acknowledged once (store `limitsAcknowledgedAt`).
- **Persistent usage chip** in the header: "PPT 1/1 left - Outlines 3/3 - Sources 3/3".
- **Before each limited action**, show remaining count: e.g. "This uses your 1 PPT for today" with a confirm button on PPT generation.
- When a limit is reached: say which one, when it resets, and offer the own-key option.
- **Landing/login page** also mentions the limits and the own-key option.
- Limit text comes from `limits.ts` so UI and enforcement never disagree.

## 9B Own-key gateway
- Providers: Gemini (aistudio.google.com/apikey), NVIDIA (build.nvidia.com, keys `nvapi-`).
- **Stored encrypted server-side**: AES-256-GCM, secret in env (`KEY_ENCRYPTION_SECRET`) with a key-version field so the secret can be rotated; Firestore doc `users/{uid}/private/apiKeys` that clients cannot read.
- Never logged, never returned to the browser (last 4 chars only). "Test key" before saving; Remove key anytime.
- Tell users plainly: the key is stored encrypted, used only for their requests, deletable anytime. (You, as the host, technically control the decryption secret, so protect your env vars and keep the privacy note honest.)
- Invalid/revoked key mid-generation: stop cleanly, ask for a new key. If a user removes their key, they fall back to the daily limits.
- Step-by-step guides for each provider shown in the UI.

## Remaining flaws and fixes
| # | Problem | Fix |
|---|---|---|
| 1 | Free-tier quota is per requests/min and per day, shared by ALL users | Count AI calls, global cap, queue + backoff on 429, lighter fallback model |
| 2 | Client-side limit checks are bypassable | Server-only enforcement with verified ID token |
| 3 | Fake accounts bypass limits | `email_verified`, Firebase App Check, optional IP rate limit |
| 4 | Long uploads/transcripts burn tokens | Caps on file size, pages, input tokens (everyone) |
| 5 | Admin emails in repo are exposed if repo is public | Server-only import, or `ADMIN_EMAILS` env var |
| 6 | Stored keys are a security liability | Encryption, isolated doc, no logs, rotation, rules deny client access |
| 7 | Embeddings differ per provider; switching breaks retrieval | Tag chunks with embedding model; one model per project; re-index on switch |
| 8 | NVIDIA/Gemini differ in structured JSON | Provider interface + zod + one retry |
| 9 | Free-tier Gemini content may be used by Google to improve products | Tell users; recommend own paid-tier key for private books; check current terms |
| 10 | Vercel function time limits | Generate slide-by-slide/stream; check plan `maxDuration`; Hobby is non-commercial |
| 11 | Own-key users cost you nothing but can still hit Vercel/Firestore costs | Keep technical limits; watch Firebase/Vercel usage |
| 12 | UTC vs IST day boundary | Use Asia/Kolkata date |

## Later improvements
- Admin usage dashboard, outline/slide caching, waitlist UI when global cap is hit, credits system if the 3-bucket limits feel rigid.

## Still open
- Embedding behaviour when a user switches provider (prompt asks you before building).
- Whether to keep the 15/day slide-regeneration allowance.

# Phase 9C - Appearance (Light / Dark / System)

Branch: `phase-9` (never touch `main`). Part of Phase 9, built after 9A and 9B.

## Goal
Settings > Appearance lets users choose Light, Dark or System. System is the default and follows
the device setting live.

## Decisions
1. Modes: "light", "dark", "system". Default when nothing is saved: "system".
2. Instant load: preference is read from `localStorage` (`present_ppt_theme`) by a tiny blocking
   script in `<head>` before first paint, so there is no white flash.
3. Sync: when signed in, the choice is also saved to the user's profile (`users/{uid}.preferences.theme`)
   and applied on login on any device. localStorage stays the fast path.
4. No new dependency; small custom provider.
5. Slide content is never themed by the app theme. Slide preview, thumbnails, Mermaid diagrams and
   all .pptx/image exports always use the deck's own slide theme.

## Design
- Resolved theme = stored mode, or the OS preference when mode is "system".
- Apply to `<html>`: `data-theme="light|dark"` (resolved value), `style="color-scheme: light|dark"`,
  and update `<meta name="theme-color">`.
- Semantic CSS tokens in `globals.css` (background, surface, border, text, muted text, accent,
  danger, success, focus ring) with light and dark values. Components use tokens, not hard-coded colors.
- If Tailwind v4 is used, define the dark variant against the `data-theme` attribute, not only the media query.
- Live OS changes: listen to `matchMedia("(prefers-color-scheme: dark)")` only while mode is "system".
- Applies to every route: app shell, /dashboard, /settings, /signin, 3-pane workspace, modals,
  inputs, cards, status badges, error banners, public pages.
- Slide Canvas Isolation: slide canvas, thumbnails, Mermaid render and export pipeline live in a
  scope that forces the light/slide theme. If export captures DOM, force that scope during capture.

## Settings UI
- New "Appearance" card in /settings with three option cards: Light, Dark, System.
- System shows the resolved OS theme, e.g. "System (currently Dark)".
- Selected state is clear, keyboard accessible (radio-group semantics), applies immediately.

## Risks and fixes
| Risk | Fix |
|---|---|
| White flash on reload | Blocking inline script before paint; `suppressHydrationWarning` on `<html>` |
| localStorage unavailable or tampered | try/catch; unknown value falls back to "system" |
| Slides look inverted | Isolation scope; test that slide styles do not change with theme |
| Exports pick up dark colors | Export never reads app tokens/computed UI styles |
| Poor contrast in dark mode | Check text and controls for WCAG AA contrast; visible focus ring |
| Native controls/scrollbars stay light | `color-scheme` set on `<html>` |
| Badges/banners (green, blue, red) unreadable | Dedicated dark variants for status colors |
| Theme differs between devices | Sync to user profile on login |

## Tests
- Default resolves to system; system follows the OS value.
- Light and dark persist and survive reload; corrupt values fall back to system.
- OS change updates the UI only when mode is "system".
- Slide canvas styles are identical in light and dark.
- Profile sync applies the saved theme after login.

## Done when
- Fresh visitor sees System behavior with no flash, in both OS themes.
- Choice persists across reload and across devices after login.
- Slides and exported files look the same regardless of app theme.
- typecheck, lint, test and build pass.

# Phase 9D - Separate API key pools (admin vs normal users)

Goal: admins keep working even if normal users exhaust the shared quota. Applies to Gemini and NVIDIA.

## Key resolution (per request, server-side)
1. User has a valid own key -> use ONLY their key/provider (unchanged, never your keys).
2. Verified admin (token email in admins file, email_verified) -> ADMIN pool.
3. Everyone else -> PUBLIC pool (only if free limits allow; with limits at 0 this is not reached).
Pools never fall back to each other: a drained public pool must not use the admin keys, and the
admin pool must not be used for normal users.

## Environment variables
GEMINI_API_KEY_ADMIN, NVIDIA_API_KEY_ADMIN, GEMINI_API_KEY_PUBLIC, NVIDIA_API_KEY_PUBLIC.
Legacy GEMINI_API_KEY / NVIDIA_API_KEY: treated as the PUBLIC pool; admins fall back to the legacy
keys only while the admin vars are missing, with a one-time warning in logs.
Set in Vercel for the right environments (Production / Preview).

## Isolation rules (important)
- Gemini rate limits are per Google Cloud PROJECT, not per key. Create the admin key in a separate
  Google Cloud project/AI Studio project from the public key, otherwise they share one quota.
- NVIDIA: use a separate account for the admin key (limits are likely per account; verify in docs).
- Purpose is isolation by role, not multiplying free quota for one user pool. Do not rotate many projects
  to bypass limits; Google's terms prohibit circumventing limits, so check current terms.
- Admin and public key values must differ; the app refuses to start the pool if they are identical.

## Behavior
- Same fallback chain (models, retries) as now, but only within the pool's own provider keys.
- Embeddings and query embeddings use the same pool rules.
- Usage counters per pool: `usage_global/{date}_{pool}` (admin | public); caps per pool; busy/quota
  errors in one pool never touch the other.
- Admin tab shows per-pool usage and last error; never shows keys.
- Logs include `pool` (admin | public | own); never keys.
- `npm run check:models` tests each pool's keys separately.

## Risks
| Risk | Fix |
|---|---|
| Both keys in one Google project share quota | Separate projects; README warning |
| Admin check spoofed | Verified ID token + email_verified, server-only admin list |
| Public pool abuse bypassing limits | Limit checks before any provider call; tests |
| Leaked key | Independent rotation per pool; keys only in server env |
| Admin used by normal users via bug | Pool chosen only from verified server-side role |

## Done when
- Draining the public pool (simulated 429/503) does not affect admin generation.
- Own-key users never touch either pool.
- Missing admin vars warn and fall back as described; identical keys are rejected.
- typecheck, lint, test, build pass.

# Phase 9E - SerpApi image search + in-browser PPT Editor

Branch: continue on the Phase 9 branch. Planned only; not started.

## Goal
Workspace tabs become: 1. Intake, 2. Outline, 3. PPT Draft, 4. PPT Editor. Users edit the deck in the
browser, then export a .pptx from the editor.

## Scope
- **Image search:** SerpApi Google Images behind the existing visuals provider interface (key server-side
  only, never scraped). Results are imported into project Storage through the existing safe image
  import route, with attribution and a "verify reuse rights" label.
- **PPT Editor tab:** slide list, canvas with direct editing of text, bullets, layout, image and diagram,
  undo/redo, autosave, citation inspection, and Export PPTX from the same tab.
- **Quotas:** SerpApi calls are counted separately from AI calls with their own daily cap.
- **Site icon (favicon):** the site has no icon in the browser tab or title bar. Add the project icon
  using the Next.js App Router file convention (`app/icon.png` or `app/icon.svg`, plus
  `app/apple-icon.png`), so it appears in tabs, bookmarks and the home-screen shortcut. Keep it
  simple and legible at 16x16, match the single accent colour, and add the same mark to the header.

## Risks
| Risk | Fix |
|---|---|
| SerpApi cost and rate limits | Per-user daily cap, cached results, clear error states |
| Copyright of search results | Attribution, reuse-rights label, never auto-insert silently |
| Editor and export drift | One shared slide renderer and layout rules for preview and .pptx |

## Done when
- Image search, import, edit and export work end to end; typecheck, lint, test, build pass.

# Phase 9F - UI/PPTX Polish & Import Theme Fix

Planned only; not started. Runs after 9E is approved. Analysis done 2026-12-18 against the working
tree (no code changed).

## 9F.1 Import Theme bug report

**Symptom.** Choosing a .pptx with "Import Theme" (Slides tab) shows a success notice, but the deck
looks unchanged or turns plain white/black/blue. The notice and preview footer nearly always say
`"Office Theme"`. Re-importing a deck exported by this app (e.g. a Warm Lecture deck) does not bring
back its colours or fonts.

**What works.** The UI trigger, `PATCH /api/projects/[id]` (`set-theme`), the zod schema, the Firestore
write, the `onThemeChange` state update and `resolveSlideTheme` all work. A probe that ran
`parsePptxTheme` on `Microbiology in Fresh Fish_….pptx` and `tmp/export.pptx` returned a valid theme
with no error.

**Root cause: the importer reads the wrong part of the file.**
`lib/design/pptx-theme.ts` reads only `ppt/theme/theme1.xml` and the master `titleStyle`/`bodyStyle`
(lines 177-264, 282-306). Most real decks, and **every deck this app exports**, keep the stock
Office colour scheme there (`dk1=000000`, `lt1=FFFFFF`, `accent1=4472C4`, theme name
`"Office Theme"`). PptxGenJS (`lib/export/pptx.ts`) draws the real design as direct shapes and runs
on each slide: `srgbClr FFF8EE/7C2D12/B45309`, `typeface Cambria/Segoe UI`. It never writes a theme
or master. The parser does what it was written to do, but the result is the generic Office palette.
Smaller faults add to this:
1. Lines 243-246: the name prefers `<a:theme name>`, which is almost always "Office Theme". The file
   name is used only as a fallback, so every import looks the same.
2. Lines 282-286: the parser takes the theme file with the lowest name in sort order instead of
   following `slideMaster1.xml.rels`. With 10+ themes, `theme10` sorts before `theme2`, and the
   master's own theme may be skipped.
3. Line 248: `headerStyle` is always `"bar"`.
4. Background images and gradients (`p:bg/p:bgPr/a:blipFill|gradFill`) in slides, layouts and
   masters are ignored, and so are fills on slide layouts.
5. No test exists for `lib/design/pptx-theme.ts`. `parseXml` returns `null` when `DOMParser` is
   missing, so the function only works in the browser.
6. The preview footer shows `theme.name` (`components/workspace/slide-preview.tsx:495`), which puts
   "Office Theme" on every slide. The export has no such footer, so preview and export differ.

**Recommended fix.**
- Find the theme through the relationship chain: `presentation.xml` → first `slideMaster` →
  `slideMaster1.xml.rels` → `theme`.
- Use the scheme colours only when they differ from the stock Office scheme. Otherwise, or as well,
  read the colours actually used. Look at the background fill in the first slide, its layout and its
  master (`p:bg` solid fill), then count the most common `srgbClr`/`schemeClr` fills on large shapes
  and title runs in the first 1-5 slides. Use those to pick background, primary (title run colour),
  accent (most used non-neutral fill) and surface (light card fill). Get the fonts from title and
  body `a:latin typeface` runs.
- Name the theme after the file (`"<file> theme"`). Use `<a:theme name>` only when it is not
  "Office Theme".
- Infer `headerStyle`: a full-width thin rectangle at y≈0 means `bar`, a tall thin one at x≈0 means
  `side`, otherwise `rule`.
- If nothing differs from the stock Office scheme, show a visible warning instead of a false
  success: "This file uses the default Office theme; no custom colours were found."
- Show a palette preview (swatches and font names) before applying, with Apply / Cancel buttons.
- Accept only one-word font family names in the export (see 9F.3).

**Bug acceptance criteria.**
- Importing a .pptx exported by this app in each built-in theme recovers background, primary and
  accent within ΔE ≤ 5, plus the heading and body font names.
- Importing a stock Office deck shows the "default Office theme" warning and does not switch the
  deck theme silently.
- The imported theme is named after the file, persists after reload, appears in the selector, and is
  used by both the preview and the exported .pptx.
- Unit tests cover the master→theme relationship, theme10 vs theme2 ordering, the slide-colour
  fallback, a stock Office file, a corrupt zip and a file with no theme.

## 9F.2 Web UI evaluation (prioritised)

P1 - functional and visible
1. **Theme controls** (`slides-tab.tsx` 658-716): the label "Import Theme" is a bare
   `<label>` around an `sr-only` input, with no keyboard focus ring. The select width is capped at
   `max-w-[9rem]`, which cuts off theme names. Errors and notices appear far below, inside the
   scroll area. Move the theme feedback next to the controls, add a visible focus state, and show
   palette swatches in the selector.
2. **Dark mode coverage** (`app/globals.css`): colours are swapped one class at a time. Classes in
   use with no dark variant include `bg-blue-100/200/300`, `bg-amber-100`, `bg-red-100`,
   `border-red-300`, `border-emerald-200`, `text-emerald-50/100` and `text-red-*` beyond 800.
   Lines 148-151 make `.bg-blue-700` force white text everywhere. Replace these with semantic
   tokens (`--theme-*`) and add a lint/grep check that flags unmapped palette classes.
3. **Status chip colours**: the "Saved" (`text-emerald-700`), "Unsaved" and "Autosave failed"
   states use hard-coded colours that read poorly in dark mode. Use one status component.
4. **Error banners**: the theme error button uses `mt-2` inside an inline flow and the notice uses
   `ml-3`, so dismiss buttons sit in different places. Use one `<Alert>` component (role, tone,
   dismiss) across workspace, settings and dashboard.

P2 - consistency and layout
5. **Spacing and type scale**: the workspace mixes `text-xs`, `text-[11px]`, `text-sm` and `px-2/2.5/3/4`
   paddings. Define a scale (12/14/16/20/24) and spacing steps (4/8/12/16/24) and apply them to
   headers, pane titles and buttons.
6. **Buttons**: at least four button styles exist (border-slate-300 xs, blue-700 solid, underline
   link, emerald). Use primary, secondary, ghost and destructive variants only.
7. **3-pane responsiveness**: at `lg` with both panes open the editor column gets too narrow
   (which is why the theme row wraps). Add a minimum editor width, collapse the right pane
   automatically below ~1280px, and give mobile a sticky pane switcher with the active state.
8. **Slide list and preview**: add a selected-slide outline in the accent colour, keyboard ↑/↓
   navigation, and a fixed 16:9 thumbnail ratio. Keep the preview centred with a max width so it
   does not stretch on wide screens.
9. **Empty, locked and loading states** (`slides-tab.tsx` 549-608): add a primary action button
   ("Go to Outline" / "Generate slides") instead of text only. Use the same pattern in
   `outline-tab`, `intake-tab` and `sources-pane`.
10. **Landing, sign-in, dashboard and settings**: align the page container (`max-w-5xl`, same
    header), give project cards consistent heights, make the dashboard empty state say "Create your
    first project", and group the settings sections in cards with section headings.

P3 - micro-interactions and accessibility
11. Visible `:focus-visible` on every custom control: file labels, pane splitters and tab buttons.
12. Pane splitters: add `role="separator"`, `aria-orientation` and keyboard resize.
13. Respect `prefers-reduced-motion` for the pane `transition-[width]`.
14. Confirm destructive actions (delete source/project) in a modal that traps focus, not
    `window.confirm`.
15. Contrast: `text-slate-400` and `text-slate-500` on white for labels such as the
    `text-[11px] uppercase` caption are below 4.5:1. Raise them to slate-600.

## 9F.3 Exported .pptx improvements (`lib/export/pptx.ts`)

P1 - correctness
1. **Colours with `#`**: lines 394, 408, 522 and 532 pass `"#FFFFFF"`; every other colour has no
   hash. Normalise all colours through `rgbToPptxColor` so PowerPoint never gets an invalid
   `srgbClr`.
2. **Invalid font faces**: `fontFace: "Consolas, 'Courier New', monospace"` (lines 431, 482, 493) is
   written as one font name, which falls back to the default. Use `"Consolas"`. Make sure imported
   font stacks give only the first family (`splitFontStack`).
3. **Header overlap**: the breadcrumb (`y 0.48, h 0.25`) and title box (`y 0.65`) overlap by
   0.08". Move the title to y 0.80 with h 0.60, and the rule to y 1.45.
4. **Table overflow**: `rowH: 0.8` is fixed (line 537). More than 5 rows, or a subtitle, pushes the
   table past the footer. Work out `rowH = min(0.8, available / (rows + 1))`, cap the font at
   12-14 pt, and split onto a continuation slide when rows exceed the space.
5. **Failed-image placeholder**: "Image could not be loaded" (lines 224-227) ends up in the
   teacher's final deck. Reflow to the full-width text layout instead, and report the problem
   through the export warnings only.

P2 - layout quality
6. **No slide master or placeholders**: titles are free text boxes, so Outline view, accessibility
   reading order and "Reset slide" do not work. Define one `defineSlideMaster` per theme (background,
   bar/side/rule, footer, slide number) and place the title in a title placeholder.
7. **`fit: "shrink"`** has no effect until the user edits the text. Keep the `fitFontSize`
   estimate, apply it to the titles, subtitles, callouts and Title-slide cards as well, and set a
   14 pt minimum for body text.
8. **Fixed neutral border** `D1D5DB` (line 106) clashes with dark or warm backgrounds. Derive it from
   the theme (mix the surface and text colours).
9. **Cover slide**: the visual sits at y 1.0-4.4 while the title is centred at y 2.0. Bullet cards
   at y 4.6 can overlap the subtitle (3.8 + 0.7) when it wraps. Use a fixed cover grid: title, rule,
   subtitle, then cards, aligned to one baseline.
10. **Agenda**: every item is 20 pt bold in the accent colour, which is low contrast on light accent
    themes. Use text colour, normal weight, and an accent number chip.
11. **Equation row**: the equation is placed below the visual at `currentY + 4.8 + 0.3` and can pass
    the footer. Reserve space for it before sizing the bullet card and visual.
12. **Speaker-note citations** print the raw `sourceId`. Resolve it to the source title, then the
    page, timestamp or URL.
13. **Preview/export parity**: the preview breadcrumb uses the accent colour and the export uses
    muted; the preview footer shows the theme name and the export does not; Agenda and TwoColumn
    differ. Move the layout geometry into one shared module (numbers in inches converted to cqw) for
    both.
14. **Mermaid PNG resolution**: rasterise at 2× the placed size so diagrams stay sharp when
    projected, and keep a white or surface pad behind transparent diagrams on dark themes.
15. **Images**: contain-fit is correct. Add a thin surface frame and attribution text (licence,
    author) under each image (AGENTS.md §9).

## 9F.4 Acceptance criteria
- Import Theme criteria in 9F.1 met, with unit tests.
- Every P1 item in 9F.2 and 9F.3 fixed. P2 items fixed or listed as deferred with a reason.
- Light, Dark and System checked on `/`, `/signin`, `/dashboard`, `/settings` and
  `/projects/[id]` (all tabs and panes) at 375px, 768px, 1280px and 1920px.
- An exported deck with every layout, long text, a 7-row table, an image, a failed image, a
  Mermaid diagram and an equation opens in PowerPoint with no overlaps, no text past its box and no
  repair prompt. It matches the preview side by side.
- typecheck, lint, test and build pass.

# Phase 10 - Provider key cascade and usage rules

Status: planned only. Do not start until the user approves Phase 9F and asks for Phase 10.
Replaces the "pools never fall back" rule of Phase 9D with the ordered cascade below.
(The AdSense monetization plan, drafted earlier as Phase 10, is now Phase 12; Phase 11 is the admin panel.)

## Goal
Spend the shared keys first, then the user-tier keys, then (admins only) the admin keys. Users who
paste their own key are unlimited and never touch the site's keys. Users on the site's keys get a small
fixed number of decks.

## Keys (names exactly as stored in `.env.local` and Vercel; env names are case-sensitive)
| Tier | Gemini | NVIDIA | Who may use it |
|---|---|---|---|
| T1 Shared ("normal") | `GEMINI_API_KEY` | `NVIDIA_API_KEY` | Everyone, tried first, first time and every time |
| T2 User | `User_Gemini_Api_Key` | `NVIDIA_User_API_KEY` | Normal users and admins, only after T1 is exhausted |
| T3 Admin | `Admin_Gemini_Api_Key` | `NVIDIA_Admin_API_KEY` | Admins only, only after T1 and T2 are exhausted |
| Own key | user's saved key (encrypted, BYOK from Phase 9B) | same | That user only; never any T1-T3 key |

## Resolution order (per request, server-side, role from the verified ID token)
1. User has a valid own key -> use only that key. Unlimited. T1-T3 are never read.
2. Otherwise try T1 (Gemini, then NVIDIA fallback, existing model/retry chain).
3. T1 exhausted -> try T2 (same chain). Applies to normal users and admins.
4. T1 and T2 exhausted -> admins only: try T3. Normal users stop with the busy message and a hint to
   add their own key (unlimited) or retry later. A normal user must never reach T3, even through a bug.
5. All allowed tiers exhausted -> existing `PROVIDERS_BUSY` error, quota refunded, error shape
   `{ code, message, retryable: true }`.
Embeddings and query embeddings follow the same cascade. Each chunk already stores its provider and
model, so mixed-tier embeddings keep working; retrieval ranks per provider (Reciprocal Rank Fusion).

## What counts as "exhausted"
- Counts: HTTP 429 / `RESOURCE_EXHAUSTED` / quota or rate-limit text, and persistent 503 after the
  existing retries. Honour `Retry-After`.
- Does not count: 400-class request errors and invalid or revoked keys (401/403). An invalid key
  skips that tier, logs `pool` and reason (never the key), and is flagged in the Admin tab.
- Cooldown: a tier marked exhausted is skipped until its retry time (default 60 s, then the provider's
  `Retry-After`; daily-quota errors wait until the next quota reset). State is stored in Firestore
  (`usage_global/key_tiers`), cached about 30 s per server instance, because serverless instances do
  not share memory. Costs about one read per request.
- A tier recovers automatically when its cooldown ends; the next request starts again at T1.

## Limits on the site's keys
- Admins: unlimited (they may spend T3).
- Users with their own key: unlimited, effective immediately after saving a valid key.
- Everyone else (using T1/T2): a small daily allowance, so deck creation is capped at 3-5 per day.
  Configurable through the existing Phase 9A limits file/env: default 3, maximum allowed value 5
  (the config refuses a larger number). Outline, regenerate and source limits keep their existing
  values. Limits are checked before any provider call and refunded when generation fails.
- Allowance is shown before the user starts and in Settings ("2 of 3 decks left today; add your own key
  for unlimited").

## Isolation rules
- Gemini limits are per Google Cloud project, not per key: create each tier's key in a separate
  project. NVIDIA: use separate accounts per tier. Verify current terms; this is isolation by role,
  not a way to multiply one pool's free quota.
- All six key values must differ; the app refuses to start a tier whose key equals another tier's.
- A missing tier is skipped with a one-time warning, not an error. T1 missing means start at T2 for
  everyone (and T3 for admins).
- Keys exist only in server env; never in the client bundle, logs or Admin tab.

## Behavior and observability
- Logs include `tier` (T1 | T2 | T3 | own), provider, model, outcome; never keys or content.
- Usage counters per tier: `usage_global/{date}_{tier}`; the Admin tab shows per-tier usage, current
  cooldown, last error and invalid-key flags.
- `npm run check:models` tests each tier's Gemini and NVIDIA keys separately.
- `lib/generation` owns the cascade behind the existing provider interface; no UI or route imports
  a key or SDK directly.

## Risks
| Risk | Fix |
|---|---|
| Normal user reaches T3 through a bug | Tier list built only from the verified server-side role; unit test per role |
| Tiers share one Google project and drain together | Separate projects; README warning |
| Cooldown state stale across instances | Firestore state with short cache; worst case one extra failed attempt |
| Flapping between tiers on partial outages | Cooldown plus the existing retry budget; deadline stays global |
| Invalid key silently skipped forever | Flag in Admin tab and log once per cooldown window |
| Free allowance bypassed by concurrent requests | Reserve quota atomically before the call (existing transaction), refund on failure |
| Embedding dimension/model mismatch across tiers | Existing per-chunk provider, model and dimension fields; per-provider ranking |

## Tests
- Role x tier matrix: normal user (T1 -> T2 -> busy), admin (T1 -> T2 -> T3 -> busy), own-key user
  (own key only, never T1-T3, unlimited).
- Exhaustion vs invalid-key classification; cooldown set, skipped and expired.
- Missing and identical keys.
- Deck allowance: 3 default, 5 maximum, refused above 5, refund on failure, own-key and admin bypass.
- Error body is `{ code, message, retryable }`.

## Done when
- Draining T1 (simulated 429) moves requests to T2; draining T2 moves admins to T3 and stops normal
  users with a clear message.
- Own-key users never touch T1-T3 and are never limited.
- A normal user cannot exceed the configured deck allowance on the site's keys.
- Admin tab shows per-tier status; no key appears anywhere client-visible or in logs.
- typecheck, lint, test and build pass; README lists the env names and the isolation warning.

## Open decisions
- Is the 3-5 deck allowance per day (matches Phase 9A) or total per account? Plan assumes per day.
- Default allowance: 3 or 5? Plan assumes 3, adjustable up to 5.
- Should the env names be renamed to one consistent style (for example `GEMINI_API_KEY_USER`)? The plan
  keeps the current names so nothing in `.env.local` or Vercel changes.
# Phase 11 - Admin panel (users, usage, logs, controls)

Status: planned only. Start after Phase 10 is tested and approved. Branch: `phase-11`.

## Goal
Give verified admins one place to see who uses the app, how much, and what went wrong, and to limit,
block or remove a user when needed. Everything is enforced on the server; the panel is only a view.

## Where it lives
- New route `/admin`, linked from the top navbar as "Admin". The link renders only when the server
  says the signed-in user is a verified admin; the route and every `/api/admin/*` call re-check it
  server-side (verified ID token, `email_verified`, admin list). Non-admins get 404, not 403, so the
  page's existence is not advertised.
- Settings keeps personal options only. The "Server key tiers" table added in Phase 10 moves from
  Settings into Admin > Overview.
- Tabs inside `/admin`: Overview, Users, User detail (drawer), Logs, Controls, Audit.

## What the admin can see
| View | Contents | Source |
|---|---|---|
| Overview | Today: active users, decks/outlines/sources/regenerations, failures, blocked attempts; key-tier status (T1-T3, cooldowns, rejected keys); global free cap used | `usage_global/*`, `usage_global/key_tiers` |
| Users | Table: name, email, role (Admin/Own key/Free), status (Active/Blocked/Suspended), joined, last sign-in, last activity, today's usage, 7-day and 30-day totals, project count | Firebase Auth `listUsers` (free) + `admin_users/{uid}` summary |
| User detail | Daily usage history (30 days), limit overrides, current block, own key present yes/no (never the key), project titles with per-project counts (sources, slides, decks, last updated), recent events, admin actions on this user | `users/{uid}/usage/*`, `admin_users/{uid}`, `activity_logs` |
| Logs | Event stream filterable by user, event type, outcome, date | `activity_logs` |
| Audit | Every admin action: who, what, target, reason, before/after, time | `admin_audit` |

Privacy rule: the admin sees metadata, project titles and counts. No document text, chunks, prompts,
slide content or API keys. The privacy policy must say admins can see project titles and usage.

## What gets logged (`activity_logs/{id}`, server-only)
- Events: sign-in, source added/failed/removed, outline generated, deck generated, slide regenerated,
  export, quota blocked, provider failure, key-tier switch (T1 -> T2 -> T3), user blocked request.
- Fields: `uid`, `event`, `outcome` (ok | failed | blocked), `tier` (T1 | T2 | T3 | own), provider,
  model, duration ms, error code, `projectId`, timestamp, `expiresAt`. Never content, prompts, tokens
  or keys; error messages pass through the existing redaction.
- Retention: chosen by the admin in Admin > Controls (7, 30 or 90 days, or a custom number of days;
  default 30), stored in `admin_settings/global.logRetentionDays`. Each log gets
  `expiresAt = createdAt + retention`; changing the setting applies to new logs and a one-off
  "apply to existing logs" action rewrites or purges older ones. Expired logs are removed by a
  Firestore TTL policy on `expiresAt` if available on the plan, otherwise a daily Vercel cron
  (Hobby allows one daily job) that deletes them in batches.
- Cost on Spark (20k writes/day): one log write per meaningful action, not per chunk or retry.
  Per-user totals live in `admin_users/{uid}` and are updated inside the existing quota transaction,
  so the Users table reads one document per user (paginated, 25 per page).

## What the admin can do (controls)
| Control | Effect | Reversible |
|---|---|---|
| Block AI usage | User can still sign in, view, edit and export existing decks (export makes no AI call); every generation, ingestion and regeneration returns `USER_BLOCKED` | Yes |
| Temporary block | Same as above with an end time (1 hour, 1 day, 7 days, custom) | Auto-expires |
| Suspend account | Firebase Auth `disabled: true` plus refresh-token revocation; user cannot sign in | Yes |
| Sign out everywhere | Revoke refresh tokens only | n/a |
| Custom limits | Per-user override of daily decks/outlines/sources/regenerations (0 = blocked for that action); can exceed the free cap of 5 for trusted users | Yes |
| Shared keys off ("own key only") | User may only use their own key; T1-T3 never used for them | Yes |
| Grant extra today | Add N credits for today without changing their limits | Expires at midnight IST |
| Reset today's usage | Zero today's counters | n/a |
| Remove saved API key | Deletes the user's encrypted own key (for abuse or a leaked key) | User can re-add |
| Delete user data | Deletes projects, sources, chunks, embeddings, outlines, decks and stored images; keeps the account | No (type the email to confirm) |
| Remove user | Delete user data plus the Firebase Auth account | No (type the email to confirm) |
| Global controls | Pause all free generation (kill switch), change free limits at runtime, global daily cap, maintenance banner, clear a key-tier cooldown, log retention days | Yes |
| Email/domain denylist | Block sign-up or usage for listed emails or domains | Yes |

Every control requires a reason, writes an `admin_audit` entry, and shows the user a clear message
("Your access has been paused by the administrator. Contact ..."). Admins cannot block, suspend or
delete themselves or another admin. Admin membership stays in `config/admins.ts` + `ADMIN_EMAILS`;
promoting admins from the panel is out of scope.

## Enforcement (server-side)
- Status and overrides live in `admin_users/{uid}` (server-only; Firestore rules deny clients).
- One helper `assertUserAllowed(uid, action)` runs inside `requireVerifiedToken`-protected routes
  before quota reservation and before any provider call; it is cached ~30 s per instance.
- Blocked responses use the shared error shape `{ code: "USER_BLOCKED", message, retryable: false }`.
- Suspension uses Firebase Auth, so even a stolen session stops after token revocation.
- Limit overrides plug into `reserveQuota`; "own key only" plugs into the Phase 10 key cascade.

## Risks
| Risk | Fix |
|---|---|
| Non-admin reaches admin data | Server checks on every `/api/admin/*`; tests per route; 404 for non-admins |
| Admin locks themselves out | Self and other-admin actions refused |
| Accidental deletion | Type-to-confirm, reason required, audit entry; delete runs as a resumable batch job |
| Spark quota (reads/writes) | Summary docs, pagination, one log per action, 30-day retention |
| Privacy | Metadata only; privacy policy updated to say admins can see usage metadata |
| Stale block cache | 30 s cache; suspension also revokes tokens |
| Log flood from retries | Log per action outcome, not per attempt |

## Tests
- Every `/api/admin/*` route: admin allowed, non-admin 404, unverified email 404.
- Blocked, temporarily blocked (expired and active), suspended, own-key-only and custom-limit users
  across ingestion, outline, slides, regenerate and export.
- Admin cannot target self or another admin; reason required; audit entry written.
- Logs never contain content or keys (redaction test).
- Delete user data removes every subcollection, including `embeddings`, and is resumable.

## Done when
- `/admin` shows Overview, Users, User detail, Logs, Controls and Audit for admins only.
- Each control works end to end and is visible in Audit.
- Blocked or suspended users get a clear message and no provider call is made.
- typecheck, lint, test and build pass; README documents the admin collections and retention.

## Decisions (confirmed by the user)
- Admin link: in the top navbar (not inside Settings).
- Admins see project titles and counts (still no document text, prompts, slide content or keys).
- Log retention: set by the admin in the panel (7 / 30 / 90 / custom days, default 30).
- Blocked users can still view and export their existing decks; only AI actions are blocked.

Phase 12 - Monetization with Google AdSense (after Phase 11; formerly Phase 10)
Reality check first
Ads can only go on public, content-rich pages. AdSense policy forbids ads on screens without publisher content, on log-in/"dead end"/error screens, and on content Google cannot evaluate (e.g. password-protected pages). So no ads in /projects/[id] (workspace), /settings, /signin, the Before-you-start screen, or any logged-in tool screen.
No ads in the generation-wait or export modal. AdSense also bars showing ads for a preset time before users can view content such as downloads (that is exactly a "wait for your .pptx" screen). Do not put Google ads there. Other networks have their own rules and a forced-wait ad hurts trust with teachers anyway.
Revenue comes from public traffic, not app usage. Most of your users are logged in, and ads cannot follow them there. Income depends on search traffic to your public guides. Expect it to be small and slow; it will not pay for Gemini usage. Keep the daily limits and own-key gateway as your real cost protection.
You need your own domain. AdSense requires you to own/control the site; *.vercel.app belongs to Vercel, and developers report rejections for that reason. Buy a cheap .com/.in and attach it in Vercel before applying.
AI-written pages are risky. AdSense does not allow ads on automatically generated content without manual review or curation. Guides must be written or genuinely edited by you; the code only publishes/ads them when marked reviewed.
Approval is never guaranteed, and policies change. Re-check the AdSense program policies before applying.
Network verdicts (corrected)
Network	Fit	Note
Google AdSense	Primary (public guides only)	Needs custom domain, legal pages, real content, consent banner for EEA/UK/CH
Carbon Ads / EthicalAds	Optional later	Aimed at developer/design audiences with approval; fit for a teacher tool is unproven, check before investing
Infolinks	Optional add-on	In-text ads distract on academic pages
Sovrn Commerce / Skimlinks	Low fit	Retail affiliate links, almost none in this app
Mediavine Journey / Media.net	Not yet	Traffic/content requirements; check current thresholds
Adsterra	Avoid	Pop-unders/aggressive formats, trust damage, AdSense forbids pop-ups on the same site
Where ads go
Route	Ads?
/guides/* (reviewed, 600+ word, human-written guides)	Yes (1-2 manual units)
/gallery/* (curated sample decks YOU made, never user decks)	Yes, only if it has real text content
/ landing, /about, /contact, /privacy-policy, /terms	No (utility/low-content pages)
/signin, /settings, /projects/*, admin, modals, wait screens	Never

Hidden for admins and own-key users everywhere. Never render ads in dev/preview builds.

Prerequisites checklist (you, not the code)
Custom domain connected in Vercel; redirect the old .vercel.app URL to it.
Public pages: /about, /contact (a real contact email), /privacy-policy, /terms, linked in the footer.
Privacy policy must honestly cover: Google/AdSense cookies and personalised ads, what Firebase/Google sign-in collects, that uploaded material and prompts are sent to Gemini/NVIDIA (or the user's own key), encrypted key storage, daily limits, how to delete data. Use a policy generator and consider legal review; I am not a lawyer.
4-6 original guides you write or properly edit (e.g. structuring a 45-minute lecture, diagram patterns, turning a chapter into exam-ready slides). Use your own screenshots and examples. Aim for useful, not padded.
1-3 curated sample decks created and reviewed by you.
Consent banner: serving personalised ads to EEA/UK/Switzerland users requires a Google-certified CMP that supports IAB TCF. Easiest: Google's free Privacy & messaging CMP inside your AdSense account (it stays current with TCF versions). Set it up before enabling ads.
public/ads.txt with the publisher line AdSense gives you (google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0).
robots.txt must not block public pages or Google's ad crawler; add sitemap.xml. App routes can be noindex.
Site verification: prefer AdSense's meta-tag/ads.txt verification so the ad script is NOT loaded site-wide.
Keep the site not directed at children under 13 (teacher audience).
Policy do's: label ads only "Advertisement"/"Sponsored Links", reserve slot height to avoid layout shift, no auto-refreshing, no pop-ups, never click your own ads.
Code design
src/config/ads.ts: ADS_ENABLED_ROUTES, slot ids, min word count. Env: NEXT_PUBLIC_ADSENSE_CLIENT_ID, NEXT_PUBLIC_ADS_ENABLED.
shouldShowAds({ pathname, user, hasOwnKey, consent }) pure function, unit-tested. Rules: route in allowlist AND production AND client id set AND not admin AND not own-key AND consent resolved AND page has reviewed: true.
<AdSlot slot="..." />: renders nothing when shouldShowAds is false (not even a placeholder), loads the AdSense script lazily only when needed, fixed min-height, "Advertisement" label.
Guides from content/guides/*.mdx with frontmatter { title, description, date, reviewed }; pages with reviewed: false are not listed, not in the sitemap, and never show ads.
Admin/BYOK status is read client-side only for hiding ads; it is not security-sensitive.
Public pages get proper metadata, canonical URL, sitemap entries.
Order
Finish Phase 9 (limits, own key).
Buy and connect the domain.
Phase 12A (public site, legal pages, robots, sitemap, ads.txt, guides infrastructure).
You write the guides and sample decks (Phase 12B).
Phase 12C (AdSlot, consent, route rules), keep NEXT_PUBLIC_ADS_ENABLED=false.
Apply to AdSense; after approval flip the flag on, check ads show only where intended.
Open decisions
Domain name and registrar.
Whether to add EthicalAds/Carbon later for logged-in screens (needs approval, uncertain fit).
Whether to show a small "ad-free with your own key" note on public pages (suggested).

## Improvements Needed (Opus Audit)

Audit date: 22 December 2026. Site: https://present-ppt.vercel.app/, viewed in Microsoft Edge at desktop, tablet and mobile (`390x844`) widths in light and dark, with System also checked on public pages. The app was viewed signed in as an admin. Nothing was generated, exported, saved or deleted.

How to read the evidence:

- **Seen live**: observed on the deployed site.
- **Tested**: reproduced in a small, harmless test.
- **From code**: found by reading the source; not triggered on the live site.

Severity counts: 0 Critical, 10 High, 23 Medium, 11 Low.

What is already sound: every project API route checks the Firebase token and scopes data by that user's ID; unsigned calls to `/api/projects` and `/api/admin/overview` return 401; nested sources, chunks and private keys are closed to client writes in `firestore.rules`; secret files are gitignored and absent from git history; no page scrolled sideways at any tested width.

### UI Improvements

#### UI-1. Expired stock photos leave slides without their image

- **Severity:** High
- **Where:** `/projects/[projectId]?tab=slides`; `lib/visuals/image-url.ts:20`, `app/api/image-proxy/route.ts:71-92`, `lib/visuals/stock.ts:145-210`, `app/api/projects/[projectId]/export/route.ts:118-135`
- **Issue:** Seen live. Temporary Pixabay links are saved with the slide and later expire. The image proxy then returned repeated 502 errors, and slide 3 of the "Refrigerated Transport System" deck shows "Image unavailable" with a list of raw tags. A permanent copy is made only during export, so a deck that is never exported loses its pictures.
- **Recommended Fix:** Copy the image to Supabase when it is picked or auto-filled. For existing decks, reuse `refreshPixabayImage` when a link fails, then store the result. Offer a "Replace image" button in the placeholder instead of the tag list.

#### UI-2. Failed source shows contradictory messages

- **Severity:** Medium
- **Where:** `/projects/[projectId]` Sources pane; `components/workspace/source-card.tsx:108-125`
- **Issue:** Seen live. A partly ready source says "174 chunks saved. Gemini embeddings failed. No chunks were saved." and then repeats the error in a red box. The teacher cannot tell whether the source is usable.
- **Recommended Fix:** Show one message for partial sources, such as "7 of 13 parts are ready and can be used. Resume to process the rest." Keep the provider error in a details line.

#### UI-3. Outline citations show internal source IDs

- **Severity:** Medium
- **Where:** `/projects/[projectId]?tab=outline`; `components/workspace/slide-item.tsx:613`
- **Issue:** Seen live. Citations read like `rY7vkvtP p.339 › 11.29 WORKING PRINCIPLE—OTEC`. The teacher cannot tell which book is meant, which weakens the main promise of traceable slides.
- **Recommended Fix:** Look up the source name from the loaded source list and show "Book title, p. 339". Use the ID only when the source has been removed.

#### UI-4. Similar file names cannot be told apart

- **Severity:** Medium
- **Where:** Sources pane, `components/workspace/source-card.tsx:101-106`; version list, `components/workspace/studio-pane.tsx:245`
- **Issue:** Seen live. Two sources both appear as "Manual of Microbiology of F..." and five deck versions as "Microbiology in Fresh Fish: S...". The full name is only in a hover title, which touch users cannot reach.
- **Recommended Fix:** Allow two lines for names, or shorten the middle so the ending stays visible. Lead version rows with the version number and date.

#### UI-5. Workspace "Try again" does not retry the failed load

- **Severity:** Medium
- **Where:** `components/workspace/workspace-page.tsx:652-668`
- **Issue:** From code. The button calls `router.refresh()`, which does not rerun the client-side load that failed, so the error can stay on screen.
- **Recommended Fix:** Move the initial load into a reusable function and call it from the button, clearing the error and showing the loading state first.

#### UI-6. Landing page has no main action

- **Severity:** Medium
- **Where:** `/`; `app/page.tsx:20-41`
- **Issue:** Seen live. The page explains the product but has no "Get started" button. Visitors must notice the small header links.
- **Recommended Fix:** Add one primary button below the introduction that leads to sign-in or the dashboard, and a plain secondary link to a sample deck once one is published.

#### UI-7. Footer leads to empty Guides and Gallery pages

- **Severity:** Medium
- **Where:** `/guides`, `/gallery`; `components/public/site-footer.tsx:5-6`
- **Issue:** Seen live. Both lists are empty, and all three guide pages and both sample deck pages return 404 because they are unpublished.
- **Recommended Fix:** Hide these footer links while no item is published, or publish the content.

#### UI-8. Sign-in privacy statement is inaccurate

- **Severity:** Medium
- **Where:** `/signin`; `app/(auth)/signin/page.tsx:29`
- **Issue:** Seen live. It says material is "stored only in your Firebase account". Source text is also sent to AI providers, and slide images are stored in Supabase.
- **Recommended Fix:** Reword to match the privacy policy: material is private to the account, stored in Firebase and Supabase, and sent to AI providers to generate content. Link to the policy.

#### UI-9. Disabled primary buttons are hard to read

- **Severity:** Low
- **Where:** `/projects/new`, Outline "Save Edits", Slides "Regenerate with instruction"; `components/ui/button.tsx:9`
- **Issue:** Seen live. White on `slate-400` has a contrast of 2.56:1 in both themes. Disabled controls are exempt from WCAG contrast rules, but these labels also explain what the user can do next.
- **Recommended Fix:** Use a pale background with darker text for the disabled state, with dark-theme equivalents.

#### UI-10. Visual marker misses uploaded images

- **Severity:** Low
- **Where:** `components/workspace/slide-list.tsx:52`
- **Issue:** From code. The green "Has a visual" dot checks `slide.image` and `slide.mermaidCode`, but not `slide.storedImage`, so slides with only an uploaded image look empty in the list.
- **Recommended Fix:** Use the shared `resolveSlideVisual` helper for the check.

#### UI-11. Generic page titles

- **Severity:** Low
- **Where:** `/signin`, 404 page and signed-in pages; `app/layout.tsx:13-16`
- **Issue:** Seen live. These pages are all titled "Present_PPT", so browser tabs and history entries look the same.
- **Recommended Fix:** Add a title template in the root layout and a title per page, including the project name in the workspace.

### Architectural Improvements

#### ARC-1. Failed reprocessing deletes a source's good content

- **Severity:** High
- **Where:** `app/api/projects/[projectId]/sources/route.ts:1354-1381`
- **Issue:** From code. The general error handler deletes every chunk for the source. If reprocessing fails after a source was already ready, or the account is blocked at that moment, the earlier working chunks are lost and existing citations lose their passages.
- **Recommended Fix:** Write each run's chunks under a new ingestion ID, switch the source to it only on success, then delete the old set. Handle blocked users before any cleanup.

#### ARC-2. Tabs and background actions can overwrite each other's edits

- **Severity:** High
- **Where:** `app/api/projects/[projectId]/slides/route.ts:248`, `:592-641`, `:730-792`; `lib/projects/slide-image-service.ts:103-175`
- **Issue:** From code. Deck changes read the whole deck, change it and write it back without a transaction or version check. An autosave from one tab can silently undo an image, regenerated slide or edit saved from another.
- **Recommended Fix:** Add a `revision` number to the active deck. Send it with every save, check and increase it in a Firestore transaction, and return 409 on a mismatch with a "Reload or keep mine" choice.

#### ARC-3. Each autosave reads the full deck history

- **Severity:** High
- **Where:** `app/api/projects/[projectId]/slides/route.ts:137-165`, `:641`; `components/workspace/slides-tab.tsx:82`; same pattern in `app/api/projects/[projectId]/outline/route.ts:141`, `:425`
- **Issue:** From code. Autosave runs 900 ms after editing stops, and each save can read up to 21 full deck documents just to rebuild a list that has not changed. At that size, about 2,400 saves would use the whole Spark allowance of 50,000 reads a day, shared by all users.
- **Recommended Fix:** Do not return history from saves. Load it when the workspace opens and after a version is created. Store small version summaries separately, or use `select()` to reduce the data transferred.

#### ARC-4. Image-heavy decks may be too large to export

- **Severity:** Medium
- **Where:** `app/api/projects/[projectId]/export/route.ts:64-80`, `:147-196`; `lib/export/load-slide-images.ts:64-123`
- **Issue:** From code; the limit was not triggered. Diagram images arrive in the request body and the finished file returns in the response, both subject to Vercel's request and response size limit of about 4.5 MB. Images also load one at a time within a 60-second function.
- **Recommended Fix:** Save the file to private storage and return a short-lived signed link. Load images three or four at a time, and compress diagrams before upload.

#### ARC-5. Quota tracking uses many writes per action

- **Severity:** Medium
- **Where:** `lib/auth/quota.ts:312-346`, `:407-450`
- **Issue:** From code. One metered action writes five or six documents plus an activity log, and a refund repeats most of them. This includes a legacy `usage` copy. Spark allows 20,000 writes a day.
- **Recommended Fix:** Keep one per-user daily counter and the global counter in the transaction. Retire the legacy copy, and calculate admin totals when needed or in a daily job.

#### ARC-6. Showing passages reads every chunk of the cited sources

- **Severity:** Medium
- **Where:** `lib/retrieval/vector.ts:318`; `app/api/projects/[projectId]/slides/route.ts:338`
- **Issue:** From code. Opening the passages for a slide loads all chunks of each cited source to show a few. One live source has 500 chunks, so a single view can cost 500 reads.
- **Recommended Fix:** Store chunk IDs with each citation and fetch only those. Until then, query by source and page, and cache results per slide.

#### ARC-7. Repeated settings, maintenance and progress requests

- **Severity:** Medium
- **Where:** `components/ui/quota-chip.tsx:25`, `components/workspace/workspace-page.tsx:182`, `:248`, `components/ads/use-viewer.ts:17`, `components/ui/maintenance-banner.tsx:18`, `components/workspace/use-source-status.ts:86`
- **Issue:** From code. Several components each fetch `/api/settings`, maintenance status is checked on every page change and window focus, and progress is polled every 1.5 seconds.
- **Recommended Fix:** Share one cached settings provider, cache maintenance status for at least a minute, and slow polling to 3-5 seconds while pausing it in hidden tabs. Source status could use the live listener the Firestore rules already allow.

#### ARC-8. Exported archives and version history grow without limit

- **Severity:** Medium
- **Where:** `app/api/projects/[projectId]/export/route.ts:165-179`; `app/api/projects/[projectId]/route.ts:128-140`; `lib/storage/supabase.ts:74-89`
- **Issue:** From code. When export archiving is on, deleting a project removes its images but not its `exports/{projectId}` files. File listing stops at 1,000 items, and old deck and outline versions are never removed.
- **Recommended Fix:** Delete the export folder with the project, page through file listings, and keep a fixed number of versions, such as the latest 20.

#### ARC-9. Very large files mix several responsibilities

- **Severity:** Medium
- **Where:** `app/api/projects/[projectId]/sources/route.ts` (1,588 lines), `components/workspace/sources-pane.tsx` (1,031), `app/api/projects/[projectId]/slides/route.ts` (1,029), `components/workspace/workspace-page.tsx` (951), `lib/generation/slides.ts` (947), `components/workspace/image-picker/image-picker.tsx` (943), `components/workspace/intake-tab.tsx` (932), `components/workspace/slides-tab.tsx` (881), `lib/export/pptx.ts` (802)
- **Issue:** From code. Routes combine validation, quota, storage and response formatting, while components combine data loading and display. This makes problems such as ARC-1 easy to miss.
- **Recommended Fix:** Split the two large routes first, one handler per action with a shared deck and source service. Then move workspace data loading into hooks. Keep behaviour unchanged and add tests before each move.

#### ARC-10. Unused and duplicated code

- **Severity:** Low
- **Where:** `app/projects/[projectId]/project-sources.tsx` (707 lines), `app/projects/[projectId]/intake/intake-client.tsx` (927 lines); `getProjectRef` and `toIsoString` in several API routes versus `lib/outline/store.ts:16`, `:85`; `loadIntakeAndGaps` in `outline/route.ts:57` and `lib/outline/route-helpers.ts:6`; project deletion in `app/api/projects/route.ts:76` and `app/api/projects/[projectId]/route.ts:117`
- **Issue:** From code. Two old screens are not imported anywhere, and shared helpers have several copies that can drift apart.
- **Recommended Fix:** Remove the two screens. Keep one copy of each helper and one project deletion route.

#### ARC-11. Important layout tests do not run by default

- **Severity:** Low
- **Where:** `tests/e2e/qa-bug-hunt.spec.ts:60`, `:86`, `:119`; `tests/e2e/main-flow.spec.ts:20`
- **Issue:** From code. Signed-in tests are skipped without a token, and the splitter test is a placeholder, so faults such as LAY-1 pass unnoticed.
- **Recommended Fix:** Use the Firebase emulator with a seeded test user, and check for overlapping header items at 360, 390, 820 and 1100 px.

### Layout Problems

#### LAY-1. Mobile header links and Admin button overlap

- **Severity:** High
- **Where:** All signed-in pages at `390x844`; `app/layout.tsx:33-60`
- **Issue:** Seen live as an admin. "Admin" (181-247 px) covers "Projects" (203-246 px) and part of "Dashboard" (136-195 px). The labels are unreadable and taps on Projects can open Admin. Non-admin accounts were not viewed; their header has very little spare room at 390 px and is likely to collide on narrower phones.
- **Recommended Fix:** Below `sm`, move Dashboard, Projects, Admin, Settings and Sign out into one menu button. Keep only the logo and menu in the bar.

#### LAY-2. Exported cover slide drops the fifth bullet

- **Severity:** High
- **Where:** `lib/export/pptx.ts:641-658`; `lib/slides/boxes.ts:41-49`
- **Issue:** From code, using a deck seen live. The canvas shows every cover bullet, but export draws at most four cards when the slide has no custom boxes. The live "Introduction to Fish Microbiology" cover has five bullets, so "Theory first approach." would be missing from PowerPoint. The export adds no warning for this.
- **Recommended Fix:** Support five cards or use a list when there are more than four. Add a test that every bullet in a deck appears in the exported file.

#### LAY-3. Editor canvas does not match the PowerPoint file

- **Severity:** Medium
- **Where:** `components/workspace/slide-canvas.tsx:230-244`, `:495-503`; `lib/design/slide-geometry.ts:11-22`; `lib/export/pptx.ts:259-270`, `:541-553`, `:582`, `:629-660`
- **Issue:** From code. The canvas header bar is almost twice as thick as in the export (1.15 versus 0.6 cqw), and the side bar is more than twice as wide (1.1 versus 0.45 cqw). The canvas leaves out the "rule" header and the deck title line. It left-aligns covers that the export centres, uses plain bullets where the export uses cards, and shrinks long text where the export has a minimum size and splits long tables.
- **Recommended Fix:** Use the shared `HEADER` values in the canvas. Then build both views from one layout description covering position, alignment, font size and card style. Compare rendered samples of every layout in tests.

#### LAY-4. Slide canvas starts too low on small screens

- **Severity:** Medium
- **Where:** `/projects/[projectId]?tab=slides` at `390x844` and `1100x800`; `components/workspace/slides-tab.tsx:692-838`, `components/workspace/workspace-mobile-header.tsx:33`
- **Issue:** Seen live. Six rows of controls sit above the slide. On a phone it starts 586 px down an 844 px screen, and at 1100 px wide it fills only the lower part of the window, ending at the bottom edge.
- **Recommended Fix:** On compact screens, combine the theme, undo, redo and text box controls into one scrollable toolbar. Hide the help text after first use and merge the slide count into the slide strip.

#### LAY-5. Canvas is small on a common laptop width

- **Severity:** Medium
- **Where:** `/projects/[projectId]?tab=slides` at `1440x900`; `components/workspace/workspace-page.tsx:701-748`, `components/workspace/slide-list.tsx:38`
- **Issue:** Seen live. With both side panes and the slide list open, the canvas is only 504 px wide, about a third of the window. Slide text is tiny while being edited.
- **Recommended Fix:** Add a focus mode that collapses both side panes, or collapse Studio by default on the Slides tab below about 1600 px. Remember the user's choice.

#### LAY-6. Resizing panes needs a mouse or keyboard

- **Severity:** Low
- **Where:** `components/workspace/layout.tsx:166-192`
- **Issue:** From code. Pane handles listen only for mouse events and arrow keys, so touch and pen users on large tablets cannot drag them. The handle is also just 6 px wide.
- **Recommended Fix:** Use pointer events with pointer capture and `touch-action: none`, and widen the invisible grab area to about 16 px.

#### LAY-7. Small touch targets

- **Severity:** Low
- **Where:** `app/layout.tsx:42-53`; `components/public/site-footer.tsx:15`; Sources "Remove" and Studio version tabs
- **Issue:** Seen live. Mobile header links are 59x16 and 43x16 px, footer links are 20 px high, and "Remove" is 44x16 px on desktop. These are easy to miss, and "Remove" is destructive.
- **Recommended Fix:** Add padding so targets are at least 24 px high everywhere and about 44 px on touch screens.

#### LAY-8. Workspace is one pixel taller than the window

- **Severity:** Low
- **Where:** `app/layout.tsx:32-33`; `components/workspace/workspace-page.tsx:690`
- **Issue:** Seen live. The header is 57 px including its border, but the workspace subtracts 56 px (`3.5rem`). The page therefore scrolls by 1 px and shows an extra scrollbar on desktop.
- **Recommended Fix:** Include the border in the header height, or share one CSS variable for the full height.

#### LAY-9. Pages contain two main landmarks

- **Severity:** Low
- **Where:** `app/layout.tsx:66` with `app/dashboard/page.tsx:20`, `app/projects/page.tsx:113`, `app/settings/page.tsx:214`, `app/(auth)/signin/page.tsx:20`, `components/workspace/workspace-page.tsx:690`
- **Issue:** Seen live. A `<main>` sits inside another `<main>`, which is invalid and confuses screen reader navigation.
- **Recommended Fix:** Keep the landmark in the root layout and change the page-level ones to `<div>`.

### Security Vulnerabilities

#### SEC-1. Private slide images can be opened without permission

- **Severity:** High
- **Where:** `supabase/setup.sql:20-45`; `lib/storage/supabase.ts:92-97`; `lib/images/slide-image-storage.ts:86`, `:106`
- **Issue:** Tested on the live site with the owner's own image. Removing the signature and using the public address returned the image (HTTP 200) without signing in. The bucket is public, so signed links give no protection and never truly expire. Someone needs the file path, or a Supabase publishable key to list files through the public read policy. Archived `.pptx` files use the same bucket.
- **Recommended Fix:** Set the bucket to private in Supabase and drop the public read policy, then update `setup.sql` to match. The script uses `on conflict do nothing`, so rerunning it will not change the existing bucket. The app already uses signed links for display, but check image display and export afterwards.

#### SEC-2. Diagrams can carry links that run scripts

- **Severity:** High
- **Where:** `components/workspace/mermaid-renderer.tsx:42`, `:185`; `lib/visuals/mermaid-rasterize.ts:178`; `lib/visuals/mermaid.ts` (`validateMermaidSyntax`)
- **Issue:** Tested in an isolated local page with the installed Mermaid version, not on the live app. With the app's `securityLevel: "loose"`, a diagram link containing `javascript:` ran when clicked. With `strict`, the link was removed. Diagram code comes from AI output, so a hostile uploaded document could try to influence it. A script on the page could act as the signed-in teacher.
- **Recommended Fix:** Use `securityLevel: "strict"` in both places. Reject `click`, `href`, `callback` and `%%{init` in validation, and clean the SVG with DOMPurify before inserting it. Add a test with a `javascript:` link.

#### SEC-3. Article import can reach internal addresses

- **Severity:** High
- **Where:** `lib/validation/source-schema.ts:82-107`; `lib/sources/article.adapter.ts:22-80`
- **Issue:** From code. The check only compares the start of the host name. It does not block `localhost`, `0.0.0.0`, IPv6 addresses, internal host names, or a public name that points to a private address. It also wrongly blocks some public addresses beginning `172.16` to `172.31`, such as `172.160.x.x`. The page is read into memory with no size limit.
- **Recommended Fix:** Use `assertPublicHttpUrl` from `lib/security/safe-fetch.ts` before the first request and every redirect. Connect to the address that was checked to prevent DNS changes between check and use, and stop reading at about 5 MB.

#### SEC-4. Source limit can be reset by the user

- **Severity:** High
- **Where:** `app/api/projects/[projectId]/sources/route.ts:606-624`
- **Issue:** From code. Reporting an upload as failed refunds one source credit every time, without checking the source's state. A signed-in user could repeat the request, even for a finished source, to avoid the daily limit and use up shared AI quota. It also marks the finished source as failed.
- **Recommended Fix:** In one transaction, accept the change only from `queued` or `processing`, and record `quotaRefundedAt` so each upload is refunded once. Return 409 otherwise.

#### SEC-5. Own-key users can use shared AI keys without limits

- **Severity:** Medium
- **Where:** `app/api/projects/[projectId]/sources/route.ts:1256-1279` compared with `:867-890`
- **Issue:** From code. Direct uploads do not pass the user ID to `embedTexts`, so the shared server keys are used even though own-key users skip the daily limits.
- **Recommended Fix:** Pass `uid` as the part upload does. Make it a required option so the compiler catches missing cases.

#### SEC-6. Missing browser security headers

- **Severity:** Medium
- **Where:** All routes; `next.config.ts`
- **Issue:** Seen live on `/`. Only HTTPS enforcement (HSTS) is set. There is no Content Security Policy (CSP), framing protection, `nosniff`, referrer policy or permissions policy. A CSP would also limit the damage from SEC-2.
- **Recommended Fix:** Add the simple headers and `frame-ancestors 'none'` first. Start the full CSP in report-only mode, allowing Firebase, Google sign-in, Supabase and image hosts, and use a nonce or hash for the theme script. Enforce it once reports are clean.

#### SEC-7. Suspended users keep access for a while

- **Severity:** Medium
- **Where:** `lib/firebase/api-auth.ts:38-49`
- **Issue:** From code. Tokens are checked without asking whether they were revoked. A suspended or signed-out account can keep using routes without a separate blocked check until its token expires, up to an hour.
- **Recommended Fix:** Check revocation for admin, generation, upload, export and delete routes. For other routes, use a short-lived cached account status to limit extra lookups.

#### SEC-8. Users can change values the server relies on

- **Severity:** Medium
- **Where:** `firestore.rules:18-20`; `lib/projects/slide-image-service.ts:118`; `app/api/projects/[projectId]/export/route.ts:103`
- **Issue:** From code. Owners can write any field on their project document directly. Resetting `imageStorageBytes` bypasses the image storage limit, and an invalid `customSlideTheme` reaches export unchecked. It affects only their own project, but uses shared storage.
- **Recommended Fix:** Limit client writes to named fields, or close them because the app already uses server routes. Validate the theme with `SlideThemeSchema` in export. Add allowed and denied rules tests.

#### SEC-9. Open image proxy

- **Severity:** Medium
- **Where:** `app/api/image-proxy/route.ts:71-92`
- **Issue:** From code. Anyone can use the proxy without signing in or a rate limit. It checks the first host but follows redirects without checking again, and reads the whole file before enforcing the size limit when the size is not declared.
- **Recommended Fix:** Handle redirects manually and recheck each host, stop reading at 8 MB, and rate-limit by IP. Copying images to storage (UI-1) should remove most need for this route.

#### SEC-10. Costly routes have no general rate limit

- **Severity:** Medium
- **Where:** `app/api/projects/route.ts:32`; `app/api/projects/[projectId]/visuals/route.ts`; `app/api/projects/[projectId]/export/route.ts:66-80`; `app/api/settings/test-key/route.ts`
- **Issue:** From code. Project creation, image search, export and key testing can be called repeatedly. Diagram data sent to export is also not validated for count, size or type.
- **Recommended Fix:** Add per-user limits with a small shared limiter, such as five exports a minute. Validate export data with zod, accepting only PNG data for known slide IDs within a size limit.

#### SEC-11. Known vulnerabilities in dependencies

- **Severity:** Medium
- **Where:** `package.json`, `package-lock.json`
- **Issue:** Tested with `npm audit --omit=dev`, which reports 8 high-severity entries, including `@grpc/grpc-js` (through Firebase), `image-size` (through PptxGenJS) and `parse5` (through jsdom). Whether each is reachable in this app was not checked.
- **Recommended Fix:** Update the parent packages where fixes exist, and use tested `overrides` otherwise. Avoid `npm audit fix --force`. Add the audit to CI.

#### SEC-12. Compressed Office files have no unpacked size limit

- **Severity:** Low
- **Where:** `lib/sources/pptx.adapter.ts:47`; `lib/sources/docx.adapter.ts`
- **Issue:** From code. A small, specially made PPTX or DOCX can expand to a very large size and exhaust the function's memory.
- **Recommended Fix:** Check the number of files and total unpacked size before reading contents, and reject files above a set limit with a clear message.

#### SEC-13. Weak separation for saved API key encryption

- **Severity:** Low
- **Where:** `lib/security/crypto.ts:12-43`
- **Issue:** From code. If `KEY_ENCRYPTION_SECRET` is missing, the Firebase private key is used instead, so changing that key would make saved user keys unreadable. Encrypted values are not tied to a user, and the fixed key version gives no way to rotate.
- **Recommended Fix:** Require a separate random secret in production, derive the key with HKDF, include the user ID as authenticated data, and support an old and a new key version during rotation.

### Suggested Order

1. **Close exposure and abuse:** SEC-1, SEC-2, SEC-3, SEC-4.
2. **Prevent lost work:** ARC-1, ARC-2, LAY-2, UI-1.
3. **Fix daily use and quota pressure:** LAY-1, ARC-3.
4. **Then:** the remaining Medium items, starting with SEC-5 and SEC-6, followed by Low items.

### Not Covered

- Generation, upload, export and delete actions were not run on the live site, to avoid changing data or using quota.
- Exported files were compared with the canvas through code, not opened in PowerPoint.
- Non-admin, blocked and own-key accounts were not viewed.
- The live Firestore rules were not compared with the repository copy.

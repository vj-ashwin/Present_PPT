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

## Risks
| Risk | Fix |
|---|---|
| SerpApi cost and rate limits | Per-user daily cap, cached results, clear error states |
| Copyright of search results | Attribution, reuse-rights label, never auto-insert silently |
| Editor and export drift | One shared slide renderer and layout rules for preview and .pptx |

## Done when
- Image search, import, edit and export work end to end; typecheck, lint, test, build pass.

# Phase 9F - Professional UI polish (webpage and PPT)

Planned only; not started. Runs after 9E is approved.

- **Webpage:** consistent spacing, type scale, and one accent colour; remove clutter and duplicated
  controls; clear empty, loading and error states; light and dark both checked.
- **PPT output:** cleaner templates, consistent margins, text always fits its box (auto-fit), aligned
  columns, images contained and never stretched, and no overlapping elements.
- **Acceptance:** side-by-side review of preview and exported .pptx for every layout with long text,
  images and diagram; no overflow or misalignment.

Phase 10 - Monetization with Google AdSense (after Phase 9)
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
Phase 10A (public site, legal pages, robots, sitemap, ads.txt, guides infrastructure).
You write the guides and sample decks (Phase 10B).
Phase 10C (AdSlot, consent, route rules), keep NEXT_PUBLIC_ADS_ENABLED=false.
Apply to AdSense; after approval flip the flag on, check ads show only where intended.
Open decisions
Domain name and registrar.
Whether to add EthicalAds/Carbon later for logged-in screens (needs approval, uncertain fit).
Whether to show a small "ad-free with your own key" note on public pages (suggested).
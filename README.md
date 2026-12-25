# Present_PPT

**AI drafts like a teaching assistant; the teacher stays the author.**

Present_PPT turns a teacher's own source material — textbook chapters, lecture notes, YouTube
lectures, articles — into clean, exam-oriented lecture slide decks. Unlike "one-click" slide
generators, Present_PPT is built around teacher control: the AI asks clarifying questions,
proposes an outline, cites its sources, and never generates a slide until the teacher approves
the plan.

> **Status:** Phase 7 complete and approved; PPTX export engine with theme system, custom `.pptx`
> theme import, Mermaid auto-fit, DOCX/PPTX browser splitting up to 100 MB, and batched source
> deletion are working. Google sign-in, project management, real source ingestion (PDF, DOCX, PPTX,
> YouTube, article), retrieval-backed intake, outline approval, licensed visuals, full deck
> generation from an approved outline, the slide editor (live preview, per-slide regeneration,
> source passages, autosave), and professional PPTX export work end to end. Specs live in
> [`Plan.md`](./Plan.md) and [`Prompt.md`](./Prompt.md).

---

## Why it exists

Most AI slide tools optimize for flashy and hands-off. Present_PPT optimizes for the opposite:

- **Teacher in control** — structured intake, outline approval, per-slide regeneration.
- **Exam-oriented** — syllabus awareness, mark weightage, frequently-asked topics, key formulas.
- **Sober and professional** — no gradients, animations, emoji, or decorative stock photos.
- **Traceable** — every slide links back to the exact page, timestamp, or URL it came from.
- **Grounded** — content is generated only from retrieved source chunks; anything untraceable is
  flagged, not silently invented.

---

## Core features

### Structured intake (the biggest differentiator)

A form-driven clarifying stage, not a free-form chat:

| Area | Captured |
| --- | --- |
| Context | Subject, unit/chapter, class level, duration (derives slide count), syllabus/exam board |
| Audience | Prior knowledge, weak areas, language |
| Style | Theory-first vs problem-first, derivations shown or skipped, number of examples |
| Exam focus | Marks weightage, previous-year questions, frequently-asked topics |
| Gaps | When sources support several treatments, the teacher is asked which one to follow |

Unanswered items are asked, never guessed.

### Source ingestion (adapter pattern)

All adapters normalize to the same chunk shape, so the rest of the pipeline never cares where
content came from.

| Source | Method |
| --- | --- |
| PDF / DOCX / PPTX | Server-side parsing (`pdf-parse`, `mammoth`, `jszip` + `xml2js`), page numbers preserved |
| YouTube URL | Captions with timestamps; "no transcript available" when absent — never a silent failure |
| Article URL | Server-side `linkedom` + Readability extraction, title and URL kept for citation |
| Notebook link | Gemini Notebook API behind a feature flag, with a clear export/upload fallback |

Uploaded files are parsed in memory on the server; the original binary is not retained. Extracted
chunks and their embeddings are stored under the project. Per-source status (`queued` /
`processing` / `ready` / `failed`) is visible in the UI, and active ingestion shows real
`chunksCompleted / totalChunks` progress plus an estimated time remaining. Sources can be added,
removed, and re-processed when their original URL is recoverable; file sources must be re-uploaded.

#### Large and multi-file uploads (PDF, DOCX, PPTX)

- **All three file types** up to **100 MB** are supported. The browser splits any file larger than
  the threshold:
  - PDF: larger than 3.2 MB or 20 pages → sequential page ranges (≤ 3.5 MB, ≤ 25 pages)
  - DOCX: larger than 3.2 MB → paragraph sections of ~15,000 characters
  - PPTX: larger than 3.2 MB or 20 slides → batches of ~20 slides
  Every part stays under Vercel's 4.5 MB body limit and 300-second function timeout.
- Selected files upload one at a time through a visible queue (`File 1 of 3 • Part 2 of 5`) with an
  ETA based on the observed upload rate.
- Split files use a three-step server flow: `init` creates one parent source, `append-part` parses
  and embeds each range with its 0-based page/slide offset, and `finalize` marks the unified source
  `ready` with the total chunk count. Citations keep the original page numbers (PDF) or slide
  numbers (PPTX). DOCX sections keep heading-path metadata.
- The splitter lives in `lib/sources/client-file-splitter.ts`; shared caps are in
  `lib/sources/upload-limits.ts`.

### Outline approval

The agent proposes a slide-by-slide outline — title, one-line intent, layout type. The teacher can
edit, reorder, add, or delete entries and must approve before any slide is generated.

### Constrained slide generation

Slides are strict JSON, validated with `zod` — never free text. Limits are enforced in code, not
just in prompts:

- ~40 words per slide
- max 5 bullets per slide
- max 8 words per bullet
- long explanations go to speaker notes

A full deck is generated in sequential batches of up to four slides per provider call, so a long
outline does not overflow a single response. Each batch is repaired and validated before merging;
a failed batch falls back to its approved outline content instead of aborting the whole deck. The
Studio pane and Slides tab show live `slidesCompleted / totalSlides` progress with an estimated
time remaining, sourced from a lightweight `decks/progress` document.

Fixed layout set: **Title**, **Definition**, **Concept + Diagram**, **Formula + Example**,
**Comparison table**, **Flowchart**, **Summary**, **Exam Q&A**.

Diagrams are generated as Mermaid and rendered to SVG. Images come from Wikimedia Commons,
Openverse, or Unsplash — three candidates per slot, teacher picks one, license and attribution
stored. No Google Images scraping.

### Editor and export

- Slide list sidebar, live preview, form-based JSON editing (title, bullets, notes, layout, image,
  Mermaid code with live render).
- Per-slide "regenerate with instruction".
- Click a slide to inspect its source passages.
- Autosave.
- **Theme system**: four built-in academic themes (Academic Classic, Modern Slate, Clean Minimal,
  Warm Lecture) with distinct palettes, header/accent bars, typography pairings, and proper
  two-column Concept+Diagram layouts (bullets left, diagram right).
- **Custom `.pptx` theme import**: upload any PowerPoint or Canva-exported `.pptx` file; the app
  parses `ppt/theme/theme1.xml` and `ppt/slideMasters/slideMaster1.xml` via JSZip to extract
  the color scheme (background, primary, accent, text) and font family, then applies it
  immediately to the live 16:9 preview and persists it for export.
- `.pptx` export via PptxGenJS (16:9 widescreen): all 8 layouts rendered faithfully, Mermaid
  diagrams rasterized client-side to 2× PNG for crisp output, speaker notes and formatted
  citations embedded in PowerPoint's native notes pane, sanitized filename download.
- Mermaid diagrams auto-fit their container: hardcoded `width`/`height` stripped, `viewBox`
  preserved, `object-fit: contain` at max 290px height; generation prompted for compact
  `flowchart TD/LR` labels (≤ 6 words/node, ≤ 8 nodes) that fit 16:9 slides.

---

## Tech stack

| Layer | Choice |
| --- | --- |
| Frontend | Next.js (App Router), TypeScript, Tailwind CSS |
| Auth | Firebase Auth — Google sign-in only |
| Database | Firestore (projects, sources, chunks, and embeddings) |
| Storage | None in Phase 2 — uploads are parsed on the server and only extracted chunks are stored |
| Generation | Gemini API, structured JSON output, behind a swappable provider interface |
| Embeddings | Gemini `gemini-embedding-001` (768 dimensions) in batches of up to 100 texts / ~20k tokens, with NVIDIA NIM fallback after Gemini quota retries |
| Export | PptxGenJS (16:9, theme-aware, Mermaid→PNG rasterization) |
| Diagrams | Mermaid → SVG (auto-fit, viewBox-preserving) |
| Themes | 4 built-in + custom `.pptx` import (JSZip XML parsing) |
| Hosting | Vercel (Hobby/free tier) |
| Long jobs | Vercel/Netlify free-tier functions; Firebase stays on the Spark plan |

Secrets live in environment variables only and are never sent to the client.

---

## Architecture

```
                    ┌──────────────────────────┐
                    │  Next.js App (App Router)│
                    │  intake · outline · editor│
                    └────────────┬─────────────┘
                                 │
        ┌────────────────────────┼────────────────────────┐
        │                        │                        │
┌───────▼────────┐     ┌─────────▼─────────┐    ┌─────────▼─────────┐
│  Source layer  │     │  Retrieval layer  │    │ Generation layer  │
│ lib/sources    │     │ lib/retrieval     │    │ lib/generation    │
│ PDF · YouTube  │     │ embed · search    │    │ Gemini provider   │
│ article · notes│     │ per slide topic   │    │ outline · slides  │
└───────┬────────┘     └─────────┬─────────┘    └─────────┬─────────┘
        │                        │                        │
        └────────────────────────┼────────────────────────┘
                                 │
                    ┌────────────▼─────────────┐
                    │  Firestore                │
                    │  users/{uid}/projects/... │
                    └────────────┬─────────────┘
                                 │
                    ┌────────────▼─────────────┐
                    │ lib/validation · lib/export│
                    │ zod limits · PptxGenJS     │
                    └──────────────────────────┘
```

### Data model

```
users/{uid}/projects/{projectId}
  ├─ sources/{sourceId}     status, type, filename/url, timestamps, errors
  ├─ chunks/{chunkId}       text, embedding, sourceId, location, headingPath
  ├─ intake/answers         structured answers from the clarifying stage
  ├─ intake/gaps            gap questions and teacher answers
  ├─ outlines/{outlineId}   approved slide-by-slide outline versions
  ├─ outlines/active        pointer to the loaded outline version
  ├─ decks/{deckId}         generated deck versions with slides, notes, citations
  ├─ decks/active           pointer to the loaded deck version
  └─ decks/progress         live generation counts, stage, and estimate inputs
```

Every document is scoped to a single user. Source, chunk, outline, and deck collections are
server-only: clients read them through authenticated API routes, and Firestore rules deny direct
nested access. The one exception is `sources/{sid}` (name, status, progress only), which the owner may
listen to for live ingestion progress; deploy `firestore.rules` for this. Without it the UI falls back to polling.

Chunk text lives in `chunks/{cid}`; chunk vectors live apart from it, packed as Float32 bytes in
`embeddings/{sourceId}-p{part}-{n}` documents, so a search reads a few documents instead of one per
chunk. Retrieval ranks each embedding provider separately and merges with Reciprocal Rank Fusion. Every
file source stores a SHA-256 `fileHash`; a duplicate upload is refused, and an unfinished one resumes.
API errors share one shape: `{ code, message, retryable }` (`error` mirrors `message`).

### Provider key cascade (Phase 10)

Server keys are used in order: T1 (`GEMINI_API_KEY`, `NVIDIA_API_KEY`) for everyone, then T2
(`User_Gemini_Api_Key`, `NVIDIA_User_API_KEY`) for users and admins, then T3 (`Admin_Gemini_Api_Key`,
`NVIDIA_Admin_API_KEY`) for verified admins only. A tier that returns a quota error (429) is skipped for
about a minute (state in `usage_global/key_tiers`); an invalid key is skipped for 10 minutes and flagged
in Settings (admins). Users who save their own key use only that key and are unlimited. Everyone else
gets a daily allowance of 3 decks by default (`DAILY_PPT_LIMIT`, never above 5). Env names are
case-sensitive; set them identically in Vercel. Use a separate Google Cloud project or NVIDIA account
per tier, otherwise tiers share one quota; a key equal to an earlier tier's is ignored.
`npm run check:models` probes each tier separately.

### Admin data and enforcement (Phase 11A)

Server-only collections (no client rules, so the catch-all deny applies): `admin_users/{uid}` (block
state, per-user limit overrides, own-key-only flag, running totals, `lastActiveAt`) with a `daily/{date}`
subcollection of per-day counts, `activity_logs/{id}`, `admin_audit/{id}` and `admin_settings/global`
(`logRetentionDays`, default 30; `pauseFreeGeneration`). Logs store short codes and ids only, never
content, prompts, tokens or keys, and carry `expiresAt = createdAt + retention`. Spark has no TTL (the policy API needs billing), so expired logs are purged in batches of 200 when an admin opens the overview. Deploy the log indexes in
`firestore.indexes.json` with `npx firebase-tools deploy --only firestore:indexes --project <your-project-id>`.
`reserveQuota` and `assertFreeActionEnabled` run `assertUserAllowed` before any reservation or provider
call: blocked users get `USER_BLOCKED`, own-key-only users `OWN_KEY_REQUIRED`, and users on shared keys
`FREE_GENERATION_PAUSED` while the global pause is on. Admins are never restricted. Viewing, editing and
exporting existing decks do not call it, so they keep working for blocked users. The admin panel itself
(Phase 11B/11C) is not built yet.

### Admin panel (Phase 11)

`/admin` (verified admin emails only; everyone else gets 404) has Overview, Users, Logs and Audit tabs. It shows
metadata only: project titles and counts, usage and activity, never document text, prompts, slides or keys.

Controls, each needing a reason and writing one `admin_audit` entry with before/after: per user, block (until
unblocked, 1 h, 1 day, 7 days or custom), suspend (Auth disabled and tokens revoked), sign out everywhere, custom
daily limits, own-key-only, extra credits for today, reset today's usage, remove saved API key, delete user data
and remove user (type-the-email confirmation; `recursiveDelete` removes every nested collection and slide images,
and re-running a partial delete resumes it). Global: pause free generation, runtime free limits and global AI-call
cap, maintenance banner (`GET /api/maintenance`), clear a key cooldown, email/domain denylist, and log retention
(7 / 30 / 90 / custom days) with an "apply to existing logs" action that runs in batches of 300. Admins can not act
on themselves or other admins. Blocked, suspended and denied users still sign in and export existing decks; AI,
ingestion and regeneration actions return `USER_BLOCKED`. Settings live in `admin_settings/global`; a change can
take up to 30 seconds to reach every server instance because of a short cache.

### Source adapter contract

```ts
export interface NormalizedChunk {
  text: string;
  sourceId: string;
  location:
    | { kind: "page"; page: number }
    | { kind: "timestamp"; seconds: number }
    | { kind: "url"; url: string };
  headingPath: string[];
}

export interface SourceAdapter {
  canHandle(input: SourceInput): boolean;
  ingest(input: SourceInput): Promise<NormalizedChunk[]>;
}
```

Chunking is structural (chapter → section → subsection), not fixed token windows, so citations
stay meaningful.

### Phase 2 API

All routes require `Authorization: Bearer <Firebase ID token>` and derive the uid only from the
verified token. Client code must use `lib/api/client.ts`, which attaches the token.

| Route | Methods | Purpose |
| --- | --- | --- |
| `/api/projects` | `GET`, `POST` | List or create the signed-in user's projects |
| `/api/projects/{projectId}` | `GET`, `DELETE` | Read one project or recursively delete it |
| `/api/projects/{projectId}/sources` | `GET`, `POST`, `DELETE` | List sources; ingest a file/URL; delete a source and its chunks |

`POST /api/projects/{projectId}/sources` accepts multipart form data with `type` (`pdf`, `docx`,
`pptx`, `youtube`, or `article`) plus either `file` or `url`. It runs the adapter, generates
embeddings, writes chunks, and returns the real `ready` or `failed` source record.

---

## Repository layout

```
app/                      Next.js routes, layouts, server actions
components/               UI: source panel, intake form, outline editor, slide editor
lib/
  sources/                SourceAdapter implementations (pdf, youtube, article, notebook)
  retrieval/              embedding + vector search
  generation/             LLM provider interface, prompt builders, outline/slide generation
  validation/             zod schemas, word/bullet limit validator
  export/                 PptxGenJS export, Mermaid rendering
  firebase/               client and admin SDK setup
functions/                background/long-running jobs
tests/                    Vitest unit tests
firestore.rules           Owner-scoped profile/project rules; nested data is server-only (sources: owner read)
storage.rules             Deny-all; Phase 2 does not upload files to Cloud Storage
firebase.json             Emulator and rules configuration
netlify.toml              Netlify build configuration
Plan.md                   product and technical plan (source of truth)
Prompt.md                 build specification (source of truth)
AGENTS.md                 instructions for AI coding agents
```

---

## Getting started

### Prerequisites

- Node.js 22 (see `.nvmrc`; Next.js requires 20.9+)
- A Firebase project with Auth (Google provider) and Firestore enabled
- A Gemini API key with access to `gemini-embedding-001`
- Optional: an NVIDIA API key so ingestion can fall back to NVIDIA NIM embeddings when Gemini
  quota is exhausted
- Firebase CLI (for emulators and rules deploys) and a Vercel account for hosting

### Setup

```bash
git clone https://github.com/vj-ashwin/Present_PPT.git
cd Present_PPT
npm install
cp .env.example .env.local
npm run dev
```

Fill in `.env.local` from the Firebase console:

1. **Web config** — Project settings → General → Your apps. Copy the six
   `NEXT_PUBLIC_FIREBASE_*` values.
2. **Admin credentials** — Project settings → Service accounts → Generate new private key. Copy
   `project_id`, `client_email`, and `private_key` into the `FIREBASE_ADMIN_*` variables. Keep the
   newlines escaped as `\n`.
3. **Auth** — Authentication → Sign-in method → enable Google.
4. **Firestore** — create the database in production mode. A Storage bucket is optional because
   Phase 2 parses uploads on the server instead of storing the original files.

Deploy the rules with `npx firebase-tools deploy --only firestore:rules,storage` (or test them with
the emulators). Clients can never write to Firestore. Owners can read their own profile, projects
and source status; everything else goes through the token-verified API routes.

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generate route types and run `tsc --noEmit` |
| `npm run test` | Vitest unit tests |
| `npm run test:e2e:signed-in` | Signed-in browser tests against local Firebase emulators (needs Java 25 or later; rebuilds `.next` with test settings, so run `npm run build` again afterwards) |

### Firebase emulators (optional)

```bash
npx firebase-tools emulators:start
```

Emulator ports are configured in `firebase.json` (Auth 9099, Firestore 8080, Storage 9199, UI 4000).

### Deployment (Vercel Hobby)

1. **Push to GitHub** — `git push origin main`
2. **Import in Vercel** — New Project → Import Git Repository → Select `Present_PPT`
3. **Add Environment Variables** — Vercel Dashboard → Settings → Environment Variables
   - Copy every key from `.env.local` (see table above)
   - **No `NEXT_PUBLIC_` prefix needed for server secrets** — only the six `NEXT_PUBLIC_FIREBASE_*` values go to Vercel with that prefix
   - `FIREBASE_ADMIN_PRIVATE_KEY`: paste the single-line value with `\n` escapes
   - **Add server variables to the Preview scope too.** Vercel scopes Production, Preview, and Development separately; preview deployments do not inherit Production-only variables. Missing Firebase or AI keys in Preview will fail for reasons unrelated to app code. Use `vercel env add <NAME> preview` or tick Preview in the dashboard.
4. **Build Settings** — Vercel auto-detects Next.js; `vercel.json` enables Fluid Compute so the 300-second slides route is allowed on Hobby
   - Framework: Next.js
   - Build Command: `npm run build`
   - Output Directory: `.next` (default)
5. **Deploy** — Click Deploy; Vercel runs `npm run build` (typecheck + lint + tests) then serves the app
6. **Deploy Firestore Rules** — From your local machine (or CI):
   ```bash
   npx firebase-tools deploy --only firestore:rules
   ```
   The rules in `firestore.rules` allow owner reads only; every write goes through the API.
7. **Verify** — Open the deployed URL, sign in with Google, create a project, upload a PDF, run through intake → outline → slides → export PPTX.

#### Preview smoke test (provider failure path)
`vercel.json` currently auto-deploys only `main` (`"*": false`). To test a branch preview,
either run `vercel deploy` from the branch (requires `vercel login`) or temporarily enable that
branch in `git.deploymentEnabled`.

Run these against a Preview deployment before merging provider-resilience changes:

1. Generate an outline, then slides, and confirm both complete.
2. In the **Preview** scope only, set `GENERATION_MODELS` to `[{"provider":"gemini","model":"not-a-real-model"}]` (valid JSON, nonexistent model). Click **Generate outline** and confirm the busy message with **Try again** appears and the usage chip does not drop (the reserved credit was refunded).
3. Remove the bad Preview setting and confirm a normal run succeeds again.
4. With a test account that has saved its own API key, generate an outline and confirm the server logs show only the user's provider (never a fallback to server keys).
5. Open Vercel Logs and confirm each provider failure is one short structured JSON line, not a long stack dump.

#### CI / Pre-merge checks
`.github/workflows/ci.yml` runs these on pull requests and on `main`, plus a header overlap test, the
signed-in emulator tests and `npm audit`, which fails on high-severity findings:

```bash
npm run typecheck   # Next.js route types + tsc
npm run lint        # ESLint (0 errors)
npm run test        # Unit tests
npm run build       # Full production build
```

Require the `checks` job in the branch settings to block a PR when a gate fails.

#### Cost / Quota awareness (Vercel Hobby + Firebase Spark)
| Resource | Limit | Notes |
| --- | --- | --- |
| Vercel function body | 4.5 MB | Browser splits PDFs/DOCX/PPTX to 3.5 MB parts |
| Vercel function timeout | 300 s (Fluid Compute) | Route `maxDuration`: outline 120 s, slides 300 s, intake/visuals 60 s; generation stops at 75 s / 240 s / 45 s so a busy provider can refund before the platform limit |
| Firestore storage | 1 GiB | ~1000 projects with full decks |
| Firestore reads/day | 50k | Typical project: <500 reads |
| Firestore writes/day | 20k | Source ingestion dominates |
| Firebase Storage | 5 GB | Not used (files parsed in-memory) |

All limits are generous for a college project / demo. No paid Firebase plan is required.

### Environment variables

| Variable | Scope | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | client | Firebase web config |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | client | Firebase web config |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | client | Firebase web config |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | client | Firebase web config |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | client | Firebase web config |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | client | Firebase web config |
| `FIREBASE_ADMIN_PROJECT_ID` | server | Admin SDK |
| `FIREBASE_ADMIN_CLIENT_EMAIL` | server | Admin SDK service account |
| `FIREBASE_ADMIN_PRIVATE_KEY` | server | Admin SDK service account (newline-escaped) |
| `KEY_ENCRYPTION_SECRET` | server | Random secret that encrypts saved user API keys; set it in production |
| `KEY_ENCRYPTION_SECRET_PREVIOUS` | server | Old secret, only while rotating; still decrypts, never encrypts |
| `GEMINI_API_KEY` | server | Generation and embeddings |
| `GEMINI_MODEL` | server | Optional legacy override for the first Gemini model (defaults to `gemini-3.5-flash-lite`); prefer `GENERATION_MODELS` |
| `GEMINI_EMBEDDING_MODEL` | server | Embedding model ID (defaults to `gemini-embedding-001`) |
| `GENERATION_MODELS` | server | Optional ordered JSON fallback chain of `{"provider":"gemini"\|"nvidia","model":"..."}` entries; overrides legacy model vars |
| `NVIDIA_API_KEY` | server | Fallback generation and embedding via NVIDIA NIM |
| `NVIDIA_MODEL` | server | Optional legacy override for the first NVIDIA model (defaults to `nvidia/nemotron-3.5-lightning-30b-a3b`); prefer `GENERATION_MODELS` |
| `NVIDIA_EMBEDDING_MODEL` | server | NVIDIA embedding model ID (defaults to `nvidia/nemotron-3.5-embed-1b`) |
| `NVIDIA_BASE_URL` | server | Optional NVIDIA NIM base URL |
| `WIKIMEDIA_USER_AGENT` | server | Wikimedia Commons requests (optional, Phase 5) |
| `UNSPLASH_ACCESS_KEY` | server | Image search (optional) |
| `PEXELS_API_KEY` | server | Stock photo search via Pexels (optional) |
| `PIXABAY_API_KEY` | server | Stock photo search via Pixabay (optional) |
| `NOTEBOOK_API_ENABLED` | server | Feature flag for the Gemini Notebook adapter |
| `DAILY_PPT_LIMIT` | server | Free-tier daily PPT deck generations (default `0` = disabled) |
| `DAILY_OUTLINE_LIMIT` | server | Free-tier daily outline generations (default `0` = disabled) |
| `DAILY_SOURCE_LIMIT` | server | Free-tier daily sources added (default `0` = disabled) |
| `DAILY_SLIDE_REGENERATIONS` | server | Free-tier daily slide regenerations (default `0` = disabled) |
| `DAILY_AI_CALLS_PER_USER` | server | Free-tier daily AI calls for gap detection and diagrams (default `0` = disabled) |
| `GLOBAL_DAILY_AI_CALL_CAP` | server | Shared daily AI-call safety cap (default `1000`) |

Text generation walks the ordered model chain (Gemini then NVIDIA NIM by default; configurable
with `GENERATION_MODELS`). Each model is retried up to twice with exponential backoff and
`Retry-After` support, and failures fall through to the next model until the request's time budget
runs out. When every model is unavailable the API returns `503` with `code: "PROVIDERS_BUSY"`,
the reserved quota credit is refunded, and the UI offers a retry. Users who save their own API key
only ever use their own key and provider. Run `npm run check:models` to probe every configured model
with a tiny prompt and print `OK` or `FAIL` per model. Quota is reserved once per route request,
not per provider attempt, so retries never consume extra daily credits; a failed request refunds
that single reserved credit.

Free-tier daily limits default to `0` for users who have not saved their own API key, so
generation, source ingestion, regeneration, gap detection, and diagram generation are blocked
before any shared provider or embedding call. Admins and users with their own Gemini or NVIDIA
key remain unlimited. Set positive integer env overrides (`DAILY_*`) to restore a limited free
allowance; empty, negative, decimal, or invalid values fall back to `0`.

Document chunks are embedded in batches of up to 100
texts and roughly 20,000 estimated tokens (Gemini's per-request cap), with a one-second pause
between batches and three quota retries (2s, 5s, 10s). If Gemini still returns `429`, the remaining
batches use NVIDIA NIM and each chunk records its provider so query embedding uses the matching
model.

Never prefix a secret with `NEXT_PUBLIC_`. Only the `NEXT_PUBLIC_FIREBASE_*` values and the public
site values below are safe in the browser.

### Public site (Phase 12A)

Public, crawlable pages: `/`, `/about`, `/contact`, `/privacy-policy`, `/terms`, `/guides` and
`/gallery`, plus `sitemap.xml`, `robots.txt` and `ads.txt`. App routes are `noindex`.

| Variable | Scope | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | client | Canonical origin for metadata and the sitemap |
| `CONTACT_EMAIL` | server | Optional override of the address on the contact and legal pages |
| `NEXT_PUBLIC_ADSENSE_ACCOUNT` | client | Optional `google-adsense-account` meta tag on public pages |

These values are read at build time, so redeploy after changing them.

- Guides are `content/guides/<slug>.mdx` with `title`, `description`, `date` and `reviewed`
  frontmatter. Gallery decks are `content/gallery/<slug>.json` and must be your own decks. Only
  `reviewed: true` entries are listed, routed or put in the sitemap. Slugs use lowercase letters,
  digits and hyphens. MDX runs as code, so only commit files you trust.
- Publishing takes effect on the next deploy. In production, unpublished and unknown addresses
  return 404; `npm run dev` shows the not-found page with status 200.
- `npm run dev` also shows unreviewed drafts, marked "Draft". Production never does.
- A guide needs 600 words before it can be ad-eligible.
- `public/ads.txt` holds the AdSense publisher id (`pub-6044073472740865`). Its value for
  `NEXT_PUBLIC_ADSENSE_ACCOUNT` is `ca-pub-6044073472740865`.
- Operator details for the legal pages are in `config/legal.ts`; `CONTACT_EMAIL` overrides the address.
- **TODO:** have the privacy and terms drafts reviewed by a professional before publishing.

### Ads: EthicalAds

`components/ads/EthicalAd.tsx` shows one text ad on `/dashboard`, `/guides/<slug>` and
`/gallery/<slug>` once `NEXT_PUBLIC_ETHICALADS_PUBLISHER_ID` is set (locally in `.env.local`, live
in Vercel, then redeploy). Without it, nothing renders and no script loads. Admins see no ads.
`next.config.ts` already allows its script in the Content Security Policy.

EthicalAds is invite-only, aimed at developer sites and asks for 50,000+ monthly pageviews. Apply at
https://www.ethicalads.io/publishers/. Their rules: one ad per page, above the fold, outside the
main content.

### Ads: Google AdSense (dormant)

Kept switched off in case EthicalAds declines. `public/ads.txt` keeps the AdSense site verification.
The privacy page describes AdSense, not EthicalAds: update the privacy and terms pages before setting an
EthicalAds publisher id.

AdSense is off unless `NEXT_PUBLIC_ADS_ENABLED=true` and no EthicalAds id is set. One manual unit can appear on a reviewed guide or
gallery deck of at least 600 words. Guides need two `##` headings (the unit goes before the middle
one) and decks need two slides. Only admin accounts are exempt: users with their own API key see ads like
everyone else. Development builds and Vercel preview deployments get no ads and no AdSense script.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_ADS_ENABLED` | `true` turns ads on |
| `NEXT_PUBLIC_ADSENSE_CLIENT_ID` | `ca-pub-6044073472740865` |
| `NEXT_PUBLIC_ADSENSE_SLOT_GUIDE` | Ad unit id for guide pages |
| `NEXT_PUBLIC_ADSENSE_SLOT_GALLERY` | Ad unit id for gallery pages |

Steps in the AdSense dashboard, before enabling:

1. Wait for the site to be approved.
2. **Privacy & messaging:** create and publish the European regulations message, with your
   `/privacy-policy` page as the privacy policy URL. Ads are only requested after this message
   reports consent, so without it no ads may show.
3. **Ads > By ad unit:** create two display units and copy their ids into the variables above.
4. **Keep Auto ads off.** The AdSense script stays in memory when a visitor navigates from a guide
   to an app page, so Auto ads could place ads there.
5. Never click your own ads.

---

## Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Auth, projects, Firestore security rules | Complete |
| 2 | Source ingestion (PDF/DOCX/PPTX, YouTube, article) + embeddings | Complete — approved |
| 3 | Retrieval and clarifying-questions intake | Complete — approved |
| 4 | Outline generation with approval screen | Complete — approved |
| 5 | Slide JSON generation, limits validator, diagrams, images | Complete — approved |
| 6 | Editor: live preview, per-slide regeneration, citations, autosave | Complete — approved |
| 7 | Templates, institution branding, `.pptx` export | Planned |
| 8 | Notebook-link adapter (feature-flagged, riskiest, deliberately last) | Planned |

Deferred to a later version: OCR for scanned books, exam-prediction beyond syllabus tags,
student-facing PDF handouts and flashcards.

---

## Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Hallucination | Retrieval-only generation, per-slide citations, visible "not in sources" flag |
| Book copyright | Private per-user Firestore tree; users upload their own copies; no public sharing by default |
| Equation / figure parsing quality | Test early on real textbooks; layout-aware parsing; OCR deferred but planned |
| Cost per deck | Cap generation tokens per project; embedding is cheap, generation is metered |
| Teacher trust | One wrong formula kills adoption — click a slide to see its source page |
| Notebook API uncertainty | Adapter is feature-flagged, verified against official docs first, with a clear fallback |

---

## Documentation

- [`Plan.md`](./Plan.md) — product positioning, architecture, risks, MVP scope.
- [`Prompt.md`](./Prompt.md) — phased build specification and constraints.
- [`AGENTS.md`](./AGENTS.md) — rules for AI agents contributing to this repository.

Both `Plan.md` and `Prompt.md` are the source of truth and must not be edited.

## Supabase Storage (slide images)

Slide images are stored in a Supabase Storage bucket. The bucket must be **private**: images are shown through signed links. Run `supabase/setup.sql` in the Supabase SQL editor (safe to rerun; it also makes an existing public bucket private and raises its file limit to 50 MB), then set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (server-only, never `NEXT_PUBLIC_`) and optionally `SUPABASE_STORAGE_BUCKET` (default `present-ppt-assets`). The GitHub workflow `.github/workflows/supabase-keepalive.yml` pings the `keepalive` table every 3 days; add the `SUPABASE_URL` and `SUPABASE_ANON_KEY` repository secrets.

Exports over 4 MB do not fit in a Vercel response, so they are stored in the same bucket and downloaded through a
short-lived link. Deleting a project also deletes its images and exports. The latest 20 outline and deck versions are kept.

## Saving and security notes

- Every deck has a `revision`. A save based on an older revision gets `409 DECK_CONFLICT`, and the editor asks which
  version to keep.
- Reprocessing a source stores the new content before removing the old, so a failure keeps the working content.
- Rate limits (`lib/security/rate-limit.ts`) are held in memory per server instance. They slow abuse down; daily quotas
  are the hard limit.
- Pages send security headers from `next.config.ts`. The full Content Security Policy is
  enforced in production, except when `NEXT_PUBLIC_ADSENSE_ACCOUNT` is set: AdSense needs hosts the policy
  does not list, so it then only reports.

## Phase 9E: Google Images search and PPT Editor

Set `SERP_API_KEY` (server-only) to enable the **Google Images** tab in the image picker, next to Wikimedia, Paste image URL and Stock photos. Each real search counts against `MAX_SERP_SEARCHES_PER_DAY` (default 20 per user); cached repeats are free and AI quotas are never touched. A picked result is imported into Supabase Storage with a "verify reuse rights" label. The workspace has four tabs: Intake, Outline, PPT Draft and PPT Editor (canvas editing, undo/redo, autosave, citation inspection, Export PPTX).

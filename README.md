# Present_PPT

**AI drafts like a teaching assistant; the teacher stays the author.**

Present_PPT turns a teacher's own source material — textbook chapters, lecture notes, YouTube
lectures, articles — into clean, exam-oriented lecture slide decks. Unlike "one-click" slide
generators, Present_PPT is built around teacher control: the AI asks clarifying questions,
proposes an outline, cites its sources, and never generates a slide until the teacher approves
the plan.

> **Status:** Phase 1 in progress. The Next.js + Firebase environment is scaffolded and builds
> cleanly; authentication and project management are next. Specs live in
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
| PDF / DOCX / PPTX | Structure-aware parsing (chapter → section), page numbers preserved |
| YouTube URL | Captions with timestamps; "no transcript available" when absent — never a silent failure |
| Article URL | Readability-style extraction, title and URL kept for citation |
| Notebook link | Gemini Notebook API behind a feature flag, with a clear export/upload fallback |

Per-source status (`queued` / `processing` / `ready` / `failed`) is visible in the UI. Sources can
be added, removed, re-processed, and mixed within one project.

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
- `.pptx` export via PptxGenJS, diagrams embedded as images, speaker notes included.
- Three restrained templates: white background, one accent color, one or two fonts, left-aligned,
  generous whitespace.

---

## Tech stack

| Layer | Choice |
| --- | --- |
| Frontend | Next.js (App Router), TypeScript, Tailwind CSS |
| Auth | Firebase Auth — Google sign-in only |
| Database | Firestore, including vector search for retrieval |
| Storage | Firebase Cloud Storage (uploads, private per user) |
| Generation | Gemini API, structured JSON output, behind a swappable provider interface |
| Embeddings | Gemini embeddings, same provider interface |
| Export | PptxGenJS |
| Diagrams | Mermaid → SVG |
| Hosting | Netlify |
| Long jobs | Netlify background functions or Cloud Functions |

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
                    │  Firestore + Storage      │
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
  ├─ intake                 structured answers from the clarifying stage
  ├─ outline                approved slide-by-slide outline
  └─ slides/{slideId}       layout JSON, speaker notes, citations, assets
```

Every document is scoped to a single user. Firestore rules must enforce that a user can read and
write only their own tree.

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
firestore.rules           Firestore security rules (deny-all until Phase 1)
storage.rules             Storage security rules (deny-all until Phase 2)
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
- A Firebase project with Auth (Google provider), Firestore, and Storage enabled
- A Gemini API key
- Firebase CLI and Netlify CLI (for emulators, rules deploys, and hosting)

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
4. **Firestore and Storage** — create the database and bucket in production mode.

Rules currently deny all reads and writes. Phase 1 replaces them with owner-scoped rules.

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generate route types and run `tsc --noEmit` |
| `npm run test` | Vitest unit tests |

### Firebase emulators (optional)

```bash
npx firebase-tools emulators:start
```

Emulator ports are configured in `firebase.json` (Auth 9099, Firestore 8080, Storage 9199, UI 4000).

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
| `GEMINI_API_KEY` | server | Generation and embeddings |
| `GEMINI_MODEL` | server | Generation model ID, overridable |
| `GEMINI_EMBEDDING_MODEL` | server | Embedding model ID, overridable |
| `UNSPLASH_ACCESS_KEY` | server | Image search (optional) |
| `PEXELS_API_KEY` | server | Image search (optional) |
| `NOTEBOOK_API_ENABLED` | server | Feature flag for the Gemini Notebook adapter |

Never prefix a secret with `NEXT_PUBLIC_`. Only the `NEXT_PUBLIC_FIREBASE_*` values are safe in the
browser.

---

## Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Auth, projects, Firestore security rules | Next |
| 2 | Source ingestion (PDF/DOCX/PPTX, YouTube, article) + embeddings | Planned |
| 3 | Retrieval and clarifying-questions intake | Planned |
| 4 | Outline generation with approval screen | Planned |
| 5 | Slide JSON generation, limits validator, diagrams, images | Planned |
| 6 | Editor: live preview, per-slide regeneration, citations, autosave | Planned |
| 7 | Templates, institution branding, `.pptx` export | Planned |
| 8 | Notebook-link adapter (feature-flagged, riskiest, deliberately last) | Planned |

Deferred to a later version: OCR for scanned books, exam-prediction beyond syllabus tags,
student-facing PDF handouts and flashcards.

---

## Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Hallucination | Retrieval-only generation, per-slide citations, visible "not in sources" flag |
| Book copyright | Private per-user storage; users upload their own copies; no public sharing by default |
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

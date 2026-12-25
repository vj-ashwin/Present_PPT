# AGENTS.md

Instructions for AI coding agents working in the **Present_PPT** repository
(remote `vj-ashwin/Present_PPT`).

## 1. Read first

Before writing any code, read:

1. [`Plan.md`](./Plan.md) — product positioning, stack, phases, risks.
2. [`Prompt.md`](./Prompt.md) — the authoritative phased build specification.
3. [`README.md`](./README.md) — overview, architecture, data model, env vars.

`Plan.md` and `Prompt.md` are the **source of truth**.

> **Do not edit `Plan.md` or `Prompt.md`.** Not to fix typos, not to reformat, not to add notes.
> If a requirement seems wrong or incomplete, raise it with the user instead of changing those
> files. All agent guidance belongs in this `AGENTS.md`.

## 2. Current state

- The Next.js 16 / React 19 / Tailwind 4 environment is scaffolded and builds cleanly.
- Firebase, Firebase Admin, Gemini, PptxGenJS, Mermaid, Zod, and Vitest are installed.
- Phase 1 is complete: Google sign-in, project CRUD, and owner-scoped Firestore rules.
- Phase 2 (source ingestion + embeddings) is complete and approved.
  - Source adapters: PDF (pdf-parse), DOCX (mammoth), PPTX (jszip+xml2js), YouTube (youtube-transcript), Article (linkedom/Readability)
  - NormalizedChunk interface with page/timestamp/url locations and headingPath
  - Adapter registry pattern with `getAdapters()` and `findAdapter()` routing
  - Real server routes verify Firebase ID tokens and persist projects, sources, and chunks with the Admin SDK
  - Source status UI: queued → processing → ready → failed with reprocess action where the original input is recoverable
  - Project workspace UI: separate file, YouTube, and article forms; real loading, error, empty, and result states
  - No mock data, fake progress, or simulated processing remains in the project/source flows
  - Verification: `npm run build`, `npm run typecheck`, `npm run lint`, and `npm run test` all pass
- Phase 3 (retrieval + structured intake) is complete and approved.
  - Cosine retrieval over stored chunk embeddings with per-provider query vectors
  - Structured intake: syllabus, audience, style, duration, exam focus, and recommended slide count
  - Gap detection with Gemini generation and NVIDIA NIM fallback; intake persists and reloads
  - Batched embeddings: up to 100 texts and ~20,000 estimated tokens per Gemini request, three quota retries, then NVIDIA fallback
  - Each chunk stores `embeddingProvider`, `embeddingModel`, and dimensions; mixed-provider projects embed queries once per provider
  - Real ingestion progress: `stage`, `chunksCompleted`, `totalChunks`, `embeddingStartedAt`; UI polls and shows counts plus an ETA
  - Shared spinner/loading components; `animate-spin` is used only for real network or processing work
  - Verification: `npm run build`, `npm run typecheck`, `npm run lint`, and 99 unit tests pass; real PDF ingestion reached `ready` with mixed Gemini/NVIDIA chunks
- `firestore.rules` allows owners to read/write their profile and project metadata; nested
  sources/chunks are server-only. `storage.rules` is deny-all because Phase 2 parses uploads
  directly on the server.
- Stack: Next.js (App Router, TypeScript), Tailwind, Firebase Auth + Firestore,
  Gemini (structured JSON + embeddings), PptxGenJS, Mermaid, Zod, Vitest, pdf-parse, mammoth, jszip, youtube-transcript, @mozilla/readability, linkedom, deployed to Vercel.

## 3. Operating rules (must follow)

1. **Build one phase at a time.** The phases are defined in `Prompt.md`. Do not start Phase N+1
   while Phase N is unapproved.
2. **Stop after each phase.** When a phase is complete, summarise what was built, how it was
   verified, and what the next phase will cover. Then **wait for explicit user approval** before
   continuing. Do not merge phases together to "save time".
3. **Start with Phase 1 only** (auth, projects, Firestore rules). Nothing else.
4. **Ask before architectural decisions not covered by the spec.** If a choice is ambiguous
   (parser library, background-job mechanism, vector index configuration, OAuth scopes), ask the
   user rather than silently picking.
5. **Never modify `Plan.md` or `Prompt.md`.** See section 1.
6. **No scope creep.** Deferred items (OCR, institution branding, exam prediction, student
   handouts, flashcard export) stay out until the user asks.
7. **Secrets are server-side only.** Never expose an API key to the client. Only
   `NEXT_PUBLIC_FIREBASE_*` values may be public; never prefix a server secret with `NEXT_PUBLIC_`.
8. **Handle errors visibly.** Every failure path has a user-facing message and a loading/progress
   state. Silent failure is a bug — especially for missing YouTube transcripts or unavailable
   notebook sources.
9. **Do not scrape.** No Google Images, no notebook/LinkedIn/YouTube page scraping. Use the
   documented APIs and the provided fallbacks only.
10. **Leave the repo runnable.** After every phase, `npm run dev`, `npm run build`, and
    `npm run lint` must pass, and the phase's own flow must be manually testable.
11. **Push only after approval.** Never push until the user explicitly approves local testing and the push. When the user confirms a phase is tested and approved, commit and push the verified work. Use `Phase N completed` for the phase's approval commit. For follow-up fixes to an already-approved phase, use `Phase N bug fixed`. Never use random or auto-generated commit names. For unapproved feature work, use a non-production feature branch and do not push until the user separately approves both local testing and the push.
12. **Use `Prompt.md` as the phase-by-phase coding prompt.** Before starting any phase, read the
    corresponding Phase section in `Prompt.md` and use it as the authoritative specification for
    that phase's implementation. The `Plan.md` provides architectural context and UI architecture
    (including the 3-pane unified workspace), but `Prompt.md` is the authoritative phased build
    specification.

## 4. Architecture constraints

### Required module layout

Keep the pipeline modular. Do not collapse these into shared "utils" blobs:

```
lib/
  sources/      SourceAdapter implementations + registry
  retrieval/    embedding, vector search, chunk ranking
  generation/   provider interface, prompt builders, outline + slide generation
  validation/   zod schemas, word/bullet/limit validator, citation checks
  export/       PptxGenJS export, Mermaid rendering
  firebase/     client/admin initialization
app/            routes, layouts, server actions
components/     UI
functions/      background / long-running jobs
```

### Source adapters

Every adapter implements the same interface and returns normalized chunks:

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

- Chunk by document structure (chapter → section → subsection), never fixed token windows.
- Preserve page numbers / timestamps / URLs for citations.
- New source types are added by registering an adapter — the rest of the pipeline must not change.
- The Notebook adapter is **feature-flagged**, last, and must verify against official docs whether
  existing notebook sources can be read. If not, show "export or upload the sources directly".
  It must never be a hard dependency of the app.

### Provider interface

Gemini sits behind a thin interface for generation and embeddings so it can be swapped. Do not
import the Gemini SDK directly from UI or route components — go through `lib/generation`.

### Generation contract

- Slides are **strict JSON**, validated with `zod`. No free-form text slides.
- The provider returns structured output; validate it and fail loudly on schema mismatch.
- Layouts are limited to: Title, Definition, Concept + Diagram, Formula + Example,
  Comparison table, Flowchart, Summary, Exam Q&A.
- Enforce limits in code, not only in prompts: ~40 words/slide, max 5 bullets, max 8 words/bullet.
  The validator rejects or auto-trims; overflow goes to speaker notes.
- Generate only from retrieved chunks. Store per-slide source references. Flag anything not
  traceable to a source.
- No slide is generated before outline approval.

### Data model

```
users/{uid}/projects/{pid}
  sources/{sid}
  chunks/{cid}
  intake
  outline
  slides/{slideId}
```

Every read and write is scoped to the signed-in user. Firestore rules must be written in Phase 1
and must deny cross-user access, including nested subcollections.

## 5. Coding conventions

- TypeScript strict mode; no `any` in public interfaces, no non-null assertions as a shortcut.
- Next.js App Router: prefer Server Components; use `"use client"` only for interactive leaves.
- Server Actions or route handlers for mutations; never trust client-supplied `uid` or ownership.
- Validate every external input at the boundary (request body, form data, parsed files) with zod.
- Firebase Admin SDK only in server code; client SDK only with public config.
- Tailwind for styling; no component library that fights the restrained design language.
- Small, single-purpose modules. Name files after what they export.
- Comments explain *why*, not *what*. Do not leave commented-out code.
- Keep bundle boundaries clean: parsers, embeddings, and export code stay server-side.

## 6. Design language (applies from Phase 6 onward)

- White background, one accent color, one or two fonts, left-aligned, generous whitespace.
- No gradients, animations, emoji, glow, or decorative stock photography.
- Functional loading spinners (`animate-spin`) are permitted for active network or processing
  feedback. Keep them small, monochrome, and limited to real work; they are not decoration.
- Diagrams only where they teach something.
- Professional, college-professor style. When in doubt, remove decoration.
- Three templates maximum. Institution name/logo is optional header/footer, not a theme.

## 6.5 NotebookLM-Style Unified Project Workspace (approved UI architecture)

The project page at `/projects/[projectId]` is a single responsive 3-pane workspace:

1. **Left Pane (Sources, collapsible):** Upload/add PDF, DOCX, PPTX, YouTube, and Article sources with real-time `chunksCompleted / totalChunks` and time-remaining progress. View status badges, delete/re-process sources without leaving the page.

2. **Center Pane (Workspace Tabs — Intake | Outline | Slides):** Switch between Teacher Intake + Gap Questions, Outline Approval, and Slide Editor in place. Legacy `/projects/[projectId]/intake` redirects to `/projects/[projectId]?tab=intake` for backwards compatibility. The `Slides` tab remains locked until the outline is approved.

3. **Right Pane (Studio & History, collapsible):** Generation triggers (Detect Gaps, Generate Outline, Generate Slides, Export PPTX) plus a versioned **History** feed of generated outlines and slide decks stored under `users/{uid}/projects/{projectId}/outlines` (and `decks` in later phases) so teachers can inspect or restore prior versions.

Mobile uses a top-mounted pane switcher; desktop shows all three panes side-by-side with resizable splitters.

## 7. Definition of done (per phase)

A phase is complete only when all of these are true:

- The phase's acceptance criteria in `Prompt.md` are met, item by item.
- `npm run build`, `npm run lint`, and `npm run typecheck` pass.
- Firestore rules (when touched) are tested for both allowed and denied access.
- Error, empty, loading, and success states exist in the UI for every new flow.
- No secrets reach the client bundle.
- The README is updated if setup, env vars, or commands changed.
- A short phase summary is posted to the user, ending with a request for approval.

## 8. Phase checklist

| Phase | Focus | Gate before moving on |
| --- | --- | --- |
| 1 | Auth, projects CRUD, Firestore rules | User approves auth + project isolation |
| 2 | Source adapters, status UI, embeddings | User approves ingestion for all three sources |
| 3 | Retrieval + structured intake | User approves question coverage and persistence |
| 4 | Outline generation + approval screen | User approves the outline flow |
| 5 | Slide JSON, validator, Mermaid, images | User approves limits, citations, candidate picking |
| 6 | Editor, live preview, regenerate, autosave | User approves editing and citation inspection |
| 7 | Templates, branding, `.pptx` export | User approves exported deck in PowerPoint |
| 8 | Notebook adapter (feature-flagged) | User approves fallback behaviour |

Do not skip a gate because the next phase "depends on it".

## 9. Security and privacy

- Uploaded books and notes are private to the uploading user. No public URLs by default.
- Citations expose page/URL references to the owner only.
- Store image licenses and attribution with each asset; surface attribution in the deck.
- Rate-limit and cap generation per project to protect cost.
- Log errors with context, but never log document contents, tokens, or full API keys.

## 9.5 Hosting & Storage Constraint (approved architectural decision)

- The app deploys on Vercel (Hobby/free tier) and stays strictly on the Firebase Spark (no-billing) plan.
- Firebase Cloud Functions require the paid Blaze plan — keep all long-running jobs on Netlify Functions / Vercel Functions (free tier) instead.
- Phase 2 file uploads must use Vercel Blob (or direct server parsing into Firestore) instead of Firebase Cloud Storage.
- Spark quotas: 1 GiB Firestore storage, 50k reads/day, 20k writes/day, 5 GB Cloud Storage — sufficient for a college project and demo decks.
- Do not link a billing account to Firebase.

## 10. Commands

Once scaffolded in Phase 1:

```bash
npm run dev        # local development
npm run build      # production build
npm run lint       # lint
npm run typecheck  # tsc --noEmit
npm run test       # unit tests (validator, adapters, rules helpers)
```

## 11. When to stop and ask

Escalate to the user before:

- Adding a dependency that defines an architectural boundary (parser, vector store, canvas editor).
- Changing the data model or Firestore path structure.
- Enabling the Notebook integration or requesting new Google OAuth scopes.
- Deviating from the fixed layout set or the word/bullet limits.
- Introducing a new deployment target or background-job mechanism.
- Editing `Plan.md` or `Prompt.md` (answer is no — propose the change instead).

## 12. Quick agent workflow

1. Read `Plan.md`, `Prompt.md`, `README.md`, and this file.
2. Confirm the current phase. If it is not obvious, ask.
3. Plan the phase in a short todo list; surface any open questions before coding.
4. Implement only that phase, following the module layout.
5. Verify with build, lint, typecheck, and a manual walkthrough.
6. Update `README.md` if setup changed.
7. Summarise, state risks, and **wait for approval**.
8. After the user approves, commit and push with `Phase N completed` (or `Phase N bug fixed` for
   follow-up fixes). See section 3, rule 11.
9. **Before starting any phase, read the corresponding Phase section in `Prompt.md` and use it as the authoritative specification.** The `Plan.md` provides architectural context and UI architecture (including the 3-pane unified workspace), but `Prompt.md` is the authoritative phased build specification.


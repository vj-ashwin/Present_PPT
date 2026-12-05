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


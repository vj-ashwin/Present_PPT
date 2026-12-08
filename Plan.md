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






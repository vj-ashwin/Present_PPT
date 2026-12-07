export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-24">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-neutral-500">Present_PPT</p>
      <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">
        Lecture decks that keep the teacher in control.
      </h1>
      <p className="mt-6 max-w-2xl text-lg leading-8 text-neutral-600">
        Upload your own material, answer a short intake, approve the outline, then edit and export.
        Every slide cites its source.
      </p>
      <p className="mt-10 border-l-2 border-neutral-900 pl-4 text-sm text-neutral-500">
        Phase 2 complete: PDF, DOCX, PPTX, YouTube, and article sources are parsed,
        embedded, and stored under your projects.
      </p>
    </main>
  );
}

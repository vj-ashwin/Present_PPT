import { connection } from "next/server";
import { formatPublicFreeTierCopy } from "@/config/limit-copy";
import { getDailyLimitValues } from "@/config/limits";

export default async function Home() {
  // Render per request so env overrides to the daily limits are reflected
  // without rebuilding the app.
  await connection();
  const freeTierCopy = formatPublicFreeTierCopy(getDailyLimitValues());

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
      <p className="mt-10 border-l-2 border-neutral-900 pl-4 text-sm leading-6 text-neutral-500">
        Bring PDFs, DOCX, PPTX, YouTube lectures, or articles. Approve the
        outline before a single slide is written, then edit and export a cited
        PowerPoint deck.
      </p>
      <p className="mt-4 text-sm leading-6 text-neutral-500">
        {freeTierCopy}
      </p>
    </main>
  );
}

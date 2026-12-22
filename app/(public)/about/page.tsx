import Link from "next/link";
import { PageShell, Section } from "@/components/public/page-shell";
import { LEGAL } from "@/config/legal";
import { publicMetadata } from "@/lib/public/metadata";

export const metadata = publicMetadata({
  title: "About",
  description: "What Present_PPT does, how it works and who runs it.",
  path: "/about",
});

export default function AboutPage() {
  return (
    <PageShell title="About Present_PPT">
      <Section heading="What it does">
        <p>
          Present_PPT helps teachers turn their own material into exam-oriented lecture decks while
          keeping the teacher in charge of what gets taught.
        </p>
      </Section>
      <Section heading="How it works">
        <ol className="list-decimal pl-5">
          <li>Add sources: PDF, Word or PowerPoint files, YouTube lectures or web articles.</li>
          <li>Answer a short intake about the class, the lecture length and the exam focus.</li>
          <li>Review and approve the outline before any slide is written.</li>
          <li>Edit the slides, check their source citations and export to PowerPoint.</li>
        </ol>
        <p>AI output can be wrong, so check every slide before you teach from it.</p>
      </Section>
      <Section heading="Who runs it">
        <p>
          Present_PPT is built and operated by {LEGAL.operator} in {LEGAL.country}.{" "}
          <Link href="/contact" className="underline underline-offset-4">
            Get in touch
          </Link>
          .
        </p>
      </Section>
    </PageShell>
  );
}

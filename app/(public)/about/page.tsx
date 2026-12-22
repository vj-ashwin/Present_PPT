import { PageShell, Section } from "@/components/public/page-shell";
import { publicMetadata } from "@/lib/public/metadata";

export const metadata = publicMetadata({
  title: "About",
  description: "What Present_PPT does and who it is for.",
  path: "/about",
});

export default function AboutPage() {
  return (
    <PageShell title="About Present_PPT">
      <Section heading="What it does">
        <p>
          Present_PPT helps teachers turn their own material into exam-oriented lecture decks. You
          upload sources, answer a short intake, approve an outline, then edit the slides and export
          them to PowerPoint.
        </p>
        <p>
          Slides are drafted from the material you provide and cite where each point came from. AI
          output can still be wrong, so check every slide before you teach from it.
        </p>
      </Section>
    </PageShell>
  );
}

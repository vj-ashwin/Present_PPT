import { EntryList, PageShell } from "@/components/public/page-shell";
import { listGuides, showDrafts } from "@/lib/public/content";
import { publicMetadata } from "@/lib/public/metadata";

export const metadata = publicMetadata({
  title: "Guides",
  description: "Practical guides to planning lectures and building clear slides.",
  path: "/guides",
});

export default function GuidesPage() {
  return (
    <PageShell title="Guides">
      <EntryList
        empty="No guides have been published yet."
        entries={listGuides(undefined, showDrafts()).map((guide) => ({
          ...guide,
          date: guide.reviewed ? guide.date : `Draft · ${guide.date}`,
          href: `/guides/${guide.slug}`,
        }))}
      />
    </PageShell>
  );
}

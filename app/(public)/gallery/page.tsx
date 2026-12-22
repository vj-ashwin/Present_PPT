import { EntryList, PageShell } from "@/components/public/page-shell";
import { listGalleryDecks } from "@/lib/public/content";
import { publicMetadata } from "@/lib/public/metadata";

export const metadata = publicMetadata({
  title: "Gallery",
  description: "Curated sample lecture decks.",
  path: "/gallery",
});

export default function GalleryPage() {
  return (
    <PageShell title="Sample decks">
      <EntryList
        empty="No sample decks have been published yet."
        entries={listGalleryDecks().map((deck) => ({ ...deck, href: `/gallery/${deck.slug}` }))}
      />
    </PageShell>
  );
}

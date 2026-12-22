import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EthicalAd } from "@/components/ads/EthicalAd";
import { AdSlot } from "@/components/public/ad-slot";
import { PageShell } from "@/components/public/page-shell";
import { getAdsConfig, isProductionDeployment } from "@/config/ads";
import { countWords, getGalleryDeck, listGalleryDecks, showDrafts } from "@/lib/public/content";
import { publicMetadata } from "@/lib/public/metadata";

type Props = { params: Promise<{ slug: string }> };

// The slug decides the whole page, so block navigation instead of showing a placeholder.
export const instant = false;

export function generateStaticParams() {
  const slugs = listGalleryDecks(undefined, showDrafts()).map(({ slug }) => ({ slug }));
  // Cache Components rejects an empty list; the placeholder resolves to a 404.
  return slugs.length > 0 ? slugs : [{ slug: "_none" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const deck = getGalleryDeck((await params).slug, undefined, showDrafts());
  if (!deck) return {};
  return publicMetadata({ ...deck, path: `/gallery/${deck.slug}` });
}

export default async function GalleryDeckPage({ params }: Props) {
  const deck = getGalleryDeck((await params).slug, undefined, showDrafts());
  if (!deck) notFound();
  const slot = getAdsConfig().slots.gallery;
  const wordCount = countWords(
    deck.slides.flatMap((slide) => [slide.title, ...slide.bullets, slide.notes ?? ""]).join(" "),
  );
  const adAfter = deck.slides.length > 1 ? Math.floor(deck.slides.length / 2) - 1 : -1;
  return (
    <>
      <EthicalAd className="mx-auto max-w-3xl px-6 pt-8" />
      <PageShell title={deck.title} intro={deck.reviewed ? deck.description : `Draft, visible only in development. ${deck.description}`}>
        <ol className="space-y-6">
          {deck.slides.map((slide, index) => (
            <li key={index}>
              <div className="border border-slate-200 p-6">
                <h2 className="text-lg font-semibold text-slate-900">{slide.title}</h2>
                {slide.bullets.length > 0 ? (
                  <ul className="mt-3 list-disc pl-5 text-slate-700">
                    {slide.bullets.map((bullet, bulletIndex) => (
                      <li key={bulletIndex}>{bullet}</li>
                    ))}
                  </ul>
                ) : null}
                {slide.notes ? <p className="mt-4 text-sm text-slate-600">{slide.notes}</p> : null}
              </div>
              {slot && index === adAfter ? (
                <AdSlot
                  slot={slot}
                  pageReviewed={deck.reviewed}
                  wordCount={wordCount}
                  isProduction={isProductionDeployment()}
                />
              ) : null}
            </li>
          ))}
        </ol>
      </PageShell>
    </>
  );
}

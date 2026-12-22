import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdSlot } from "@/components/public/ad-slot";
import { GuideBody } from "@/components/public/guide-body";
import { PageShell } from "@/components/public/page-shell";
import { getAdsConfig, isProductionDeployment } from "@/config/ads";
import { countWords, getGuide, listGuides, showDrafts } from "@/lib/public/content";
import { publicMetadata } from "@/lib/public/metadata";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  const slugs = listGuides(undefined, showDrafts()).map(({ slug }) => ({ slug }));
  // Cache Components rejects an empty list; the placeholder resolves to a 404.
  return slugs.length > 0 ? slugs : [{ slug: "_none" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const guide = getGuide((await params).slug, undefined, showDrafts());
  if (!guide) return {};
  return publicMetadata({ ...guide, path: `/guides/${guide.slug}` });
}

export default async function GuidePage({ params }: Props) {
  const guide = getGuide((await params).slug, undefined, showDrafts());
  if (!guide) notFound();
  const slot = getAdsConfig().slots.guide;
  return (
    <PageShell title={guide.title} intro={guide.reviewed ? guide.description : `Draft, visible only in development. ${guide.description}`}>
      <GuideBody
        source={guide.body}
        adBreak={
          slot ? (
            <AdSlot
              slot={slot}
              pageReviewed={guide.reviewed}
              wordCount={countWords(guide.body)}
              isProduction={isProductionDeployment()}
            />
          ) : undefined
        }
      />
    </PageShell>
  );
}

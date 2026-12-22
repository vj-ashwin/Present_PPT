import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuideBody } from "@/components/public/guide-body";
import { PageShell } from "@/components/public/page-shell";
import { getGuide, listGuides } from "@/lib/public/content";
import { publicMetadata } from "@/lib/public/metadata";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  const slugs = listGuides().map(({ slug }) => ({ slug }));
  // Cache Components rejects an empty list; the placeholder resolves to a 404.
  return slugs.length > 0 ? slugs : [{ slug: "_none" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const guide = getGuide((await params).slug);
  if (!guide) return {};
  return publicMetadata({ ...guide, path: `/guides/${guide.slug}` });
}

export default async function GuidePage({ params }: Props) {
  const guide = getGuide((await params).slug);
  if (!guide) notFound();
  return (
    <PageShell title={guide.title} intro={guide.description}>
      <GuideBody source={guide.body} />
    </PageShell>
  );
}

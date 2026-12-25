import Link from "next/link";
import { listGalleryDecks, listGuides } from "@/lib/public/content";

const LINKS = [
  { href: "/about", label: "About" },
  // Hidden until something is published, so visitors never land on an empty list.
  ...(listGuides().length > 0 ? [{ href: "/guides", label: "Guides" }] : []),
  ...(listGalleryDecks().length > 0
    ? [{ href: "/gallery", label: "Gallery" }]
    : []),
  { href: "/contact", label: "Contact" },
  { href: "/privacy-policy", label: "Privacy policy" },
  { href: "/terms", label: "Terms" },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-slate-200">
      <nav aria-label="Footer" className="mx-auto flex max-w-3xl flex-wrap gap-x-6 gap-y-2 px-6 py-6">
        {LINKS.map((link) => (
          <Link key={link.href} href={link.href} className="inline-flex min-h-6 items-center text-sm text-slate-600 hover:text-slate-900 pointer-coarse:min-h-11">
            {link.label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}

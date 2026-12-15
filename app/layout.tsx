import type { Metadata } from "next";
import Link from "next/link";
import { AuthButton } from "@/components/ui/auth-button";
import { SettingsLink } from "@/components/ui/settings-link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Present_PPT",
  description: "Exam-oriented lecture decks, drafted by AI and authored by you.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      {/* Browser extensions (e.g. Grammarly, crxlauncher) inject attributes
          onto <html>/<body> before hydration; suppress only those elements'
          attribute warnings. */}
      <body
        className="bg-white text-slate-900 antialiased"
        suppressHydrationWarning
      >
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2 sm:gap-6">
              <Link
                href="/"
                className="shrink-0 text-sm font-semibold tracking-tight text-slate-900 sm:text-lg"
              >
                PRESENT_PPT
              </Link>
              <Link
                href="/dashboard"
                className="shrink-0 text-xs font-medium text-slate-600 transition-colors hover:text-slate-900 sm:text-sm"
              >
                Dashboard
              </Link>
              <Link
                href="/projects"
                className="shrink-0 text-xs font-medium text-slate-600 transition-colors hover:text-slate-900 sm:text-sm"
              >
                Projects
              </Link>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <SettingsLink />
              <AuthButton />
            </div>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}

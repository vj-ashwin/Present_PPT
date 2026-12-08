import type { Metadata } from "next";
import Link from "next/link";
import { AuthButton } from "@/components/ui/auth-button";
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
        <header className="sticky top-0 z-20 border-b border-slate-300 bg-white">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
            <div className="flex items-center gap-6">
              <Link
                href="/"
                className="text-lg font-semibold tracking-tight text-slate-900"
              >
                PRESENT_PPT
              </Link>
              <Link
                href="/dashboard"
                className="text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
              >
                Dashboard
              </Link>
              <Link
                href="/projects"
                className="text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
              >
                Projects
              </Link>
            </div>
            <AuthButton />
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}

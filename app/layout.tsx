import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminLink } from "@/components/ui/admin-link";
import { AuthButton } from "@/components/ui/auth-button";
import { BrandMark } from "@/components/ui/brand-mark";
import { MaintenanceBanner } from "@/components/ui/maintenance-banner";
import { MobileMenu } from "@/components/ui/mobile-menu";
import { QuotaChip } from "@/components/ui/quota-chip";
import { SettingsLink } from "@/components/ui/settings-link";
import { ThemeProvider } from "@/lib/theme/theme-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Present_PPT", template: "%s | Present_PPT" },
  description: "Exam-oriented lecture decks, drafted by AI and authored by you.",
};

const INITIAL_THEME_SCRIPT = `(()=>{let preference="system";try{const saved=localStorage.getItem("present_ppt_theme");if(saved==="light"||saved==="dark"||saved==="system")preference=saved}catch{}const dark=preference==="dark"||(preference==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);const resolved=dark?"dark":"light";const root=document.documentElement;root.classList.toggle("dark",dark);root.setAttribute("data-theme",resolved);root.style.colorScheme=resolved;const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.setAttribute("content",dark?"#0b1120":"#f8fafc")})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="theme-color" content="#f8fafc" />
        <script dangerouslySetInnerHTML={{ __html: INITIAL_THEME_SCRIPT }} />
      </head>
      {/* Browser extensions (e.g. Grammarly, crxlauncher) inject attributes
          onto <html>/<body> before hydration; suppress only those elements'
          attribute warnings. */}
      <body className="theme-page antialiased" suppressHydrationWarning>
        <ThemeProvider>
          <header className="sticky top-0 z-30 h-14 border-b border-slate-200 bg-white">
            <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6">
              <div className="flex min-w-0 items-center gap-2 sm:gap-6">
                <Link
                  href="/"
                  className="flex min-h-11 shrink-0 items-center gap-2 text-sm font-semibold tracking-tight text-slate-900 sm:text-lg"
                >
                  <BrandMark className="h-6 w-6 sm:h-7 sm:w-7" />
                  PRESENT_PPT
                </Link>
                <Link
                  href="/dashboard"
                  className="hidden min-h-9 shrink-0 items-center text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 sm:inline-flex"
                >
                  Dashboard
                </Link>
                <Link
                  href="/projects"
                  className="hidden min-h-9 shrink-0 items-center text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 sm:inline-flex"
                >
                  Projects
                </Link>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <QuotaChip />
                <div className="hidden items-center gap-2 sm:flex">
                  <AdminLink />
                  <SettingsLink />
                  <AuthButton />
                </div>
                <MobileMenu />
              </div>
            </div>
          </header>
          <Suspense fallback={null}>
            <MaintenanceBanner />
          </Suspense>
          <main>{children}</main>
        </ThemeProvider>
      </body>
    </html>
  );
}

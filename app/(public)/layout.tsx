import { SiteFooter } from "@/components/public/site-footer";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="min-h-[calc(100dvh-8rem)]">{children}</div>
      <SiteFooter />
    </>
  );
}

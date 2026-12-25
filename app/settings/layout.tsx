import { NOINDEX_METADATA } from "@/lib/public/metadata";

export const metadata = { ...NOINDEX_METADATA, title: "Settings" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}

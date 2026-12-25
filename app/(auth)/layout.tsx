import { NOINDEX_METADATA } from "@/lib/public/metadata";

export const metadata = { ...NOINDEX_METADATA, title: "Sign in" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}

import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Present_PPT",
  description: "Exam-oriented lecture decks, drafted by AI and authored by you.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body className="bg-white text-neutral-900 antialiased">{children}</body>
    </html>
  );
}

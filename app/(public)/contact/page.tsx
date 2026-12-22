import { PageShell } from "@/components/public/page-shell";
import { publicMetadata } from "@/lib/public/metadata";
import { getContactEmail } from "@/lib/public/site";

export const metadata = publicMetadata({
  title: "Contact",
  description: "How to reach the Present_PPT team.",
  path: "/contact",
});

export default function ContactPage() {
  const email = getContactEmail();
  return (
    <PageShell title="Contact" intro="Questions, problems or data deletion requests.">
      {email ? (
        <p className="text-slate-700">
          Email{" "}
          <a href={`mailto:${email}`} className="font-medium underline underline-offset-4">
            {email}
          </a>
          .
        </p>
      ) : (
        <p className="text-slate-700">A contact address has not been published yet.</p>
      )}
    </PageShell>
  );
}

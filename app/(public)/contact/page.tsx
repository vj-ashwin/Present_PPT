import { PageShell, Section } from "@/components/public/page-shell";
import { LEGAL } from "@/config/legal";
import { publicMetadata } from "@/lib/public/metadata";
import { getContactEmail } from "@/lib/public/site";

export const metadata = publicMetadata({
  title: "Contact",
  description: "How to reach Present_PPT.",
  path: "/contact",
});

export default function ContactPage() {
  const email = getContactEmail();
  return (
    <PageShell title="Contact" intro="Questions, problems, corrections or data requests.">
      <Section heading="Email">
        <p>
          <a href={`mailto:${email}`} className="font-medium underline underline-offset-4">
            {email}
          </a>
        </p>
        <p>
          For a problem in the app, say what you were doing and what message you saw. Do not send
          passwords or API keys.
        </p>
      </Section>
      <Section heading="Operator">
        <p>
          {LEGAL.operator}
          <br />
          {LEGAL.jurisdiction}
        </p>
      </Section>
    </PageShell>
  );
}

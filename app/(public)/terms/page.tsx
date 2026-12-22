// Review with a professional before publishing.
// Replace every [PLACEHOLDER] and confirm each statement matches how you run the service.
import { PageShell, Section } from "@/components/public/page-shell";
import { publicMetadata } from "@/lib/public/metadata";
import { getContactEmail } from "@/lib/public/site";

export const metadata = publicMetadata({
  title: "Terms",
  description: "The terms for using Present_PPT.",
  path: "/terms",
});

export default function TermsPage() {
  const email = getContactEmail() ?? "[CONTACT EMAIL]";
  return (
    <PageShell title="Terms of use" intro="Last updated: [DATE]. Operated by [OPERATOR NAME].">
      <Section heading="Your material">
        <p>
          You keep ownership of what you upload and create. Only upload material you have the right
          to use, and check the licence and attribution of any image you add to a deck.
        </p>
      </Section>
      <Section heading="AI output">
        <p>
          Generated content may be incomplete or wrong. You are responsible for reviewing it before
          using it in teaching or assessment.
        </p>
      </Section>
      <Section heading="Acceptable use">
        <p>
          Do not misuse the service, bypass usage limits or upload unlawful content. Access may be
          limited, paused or removed for misuse.
        </p>
      </Section>
      <Section heading="Availability and liability">
        <p>
          The service is provided as is, without guarantees of availability. To the extent the law
          allows, [OPERATOR NAME] is not liable for losses arising from its use.
        </p>
      </Section>
      <Section heading="Law and contact">
        <p>
          These terms are governed by the law of [JURISDICTION]. Questions: {email}.
        </p>
      </Section>
    </PageShell>
  );
}

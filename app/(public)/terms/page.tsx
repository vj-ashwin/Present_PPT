// Draft for the operator's review. Have a professional check it before publishing.
import Link from "next/link";
import { PageShell, Section } from "@/components/public/page-shell";
import { LEGAL } from "@/config/legal";
import { publicMetadata } from "@/lib/public/metadata";
import { getContactEmail } from "@/lib/public/site";

export const metadata = publicMetadata({
  title: "Terms of service",
  description: "The terms for using Present_PPT.",
  path: "/terms",
});

export default function TermsPage() {
  const email = getContactEmail();
  return (
    <PageShell
      title="Terms of service"
      intro={`Effective ${LEGAL.effectiveDate}. Present_PPT is operated by ${LEGAL.operator}, ${LEGAL.country}.`}
    >
      <Section heading="Using the service">
        <p>
          By using Present_PPT you agree to these terms and the{" "}
          <Link href="/privacy-policy" className="underline underline-offset-4">
            privacy policy
          </Link>
          . You need a Google account to create projects, and you are responsible for activity under
          it. If you are under 18, use the service only with a parent or guardian&apos;s permission.
        </p>
      </Section>
      <Section heading="Your material">
        <p>
          You keep ownership of what you upload and create. You allow us to store and process it, and
          to send it to the AI providers named in the privacy policy, only to run the service. Upload
          only material you have the right to use, and check the licence and attribution of any image
          you add to a deck.
        </p>
      </Section>
      <Section heading="AI output">
        <p>
          Generated content and source citations may be incomplete or wrong. Review every slide
          before using it in teaching or assessment. Present_PPT does not predict examination
          questions or guarantee results.
        </p>
      </Section>
      <Section heading="Acceptable use">
        <p>
          Do not upload unlawful or harmful content, infringe others&apos; rights, share other
          people&apos;s personal information without permission, attack or overload the service, or
          bypass usage limits. Access may be limited, paused or removed for misuse.
        </p>
      </Section>
      <Section heading="Limits and your own API keys">
        <p>
          Free use is subject to daily limits that may change. If you add your own API key, you are
          responsible for any charges and terms from that provider.
        </p>
      </Section>
      <Section heading="Availability and liability">
        <p>
          The service is provided as is and may change, pause or end. Keep your own copy of exported
          decks. To the extent the law allows, {LEGAL.operator} is not liable for indirect losses or
          lost data arising from use of the service. Nothing here removes rights you have under law.
        </p>
      </Section>
      <Section heading="Changes, law and contact">
        <p>
          Changes to these terms will be posted on this page with a new effective date. These terms
          are governed by the laws of {LEGAL.country}, and disputes are subject to {LEGAL.courts}.
          Questions: {email}.
        </p>
      </Section>
    </PageShell>
  );
}

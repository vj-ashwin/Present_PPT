// Draft for the operator's review. Have a professional check it before publishing.
import Link from "next/link";
import { PageShell, Section } from "@/components/public/page-shell";
import { LEGAL } from "@/config/legal";
import { publicMetadata } from "@/lib/public/metadata";
import { getContactEmail } from "@/lib/public/site";

export const metadata = publicMetadata({
  title: "Privacy policy",
  description: "What Present_PPT collects, how it is used and how to delete it.",
  path: "/privacy-policy",
});

function External({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="underline underline-offset-4" rel="noreferrer" target="_blank">
      {children}
    </a>
  );
}

export default function PrivacyPolicyPage() {
  const email = getContactEmail();
  return (
    <PageShell
      title="Privacy policy"
      intro={`Effective ${LEGAL.effectiveDate}. Present_PPT is operated by ${LEGAL.operator}, ${LEGAL.country}.`}
    >
      <Section heading="Sign-in and account data">
        <p>
          You sign in with Google through Firebase Authentication. We receive your name, email
          address, profile picture and account identifier. Your projects, sources, outlines and
          slides are stored in Google Firestore. Slide images are stored in Supabase Storage. The
          site is hosted on Vercel, which processes standard request data such as your IP address.
          These providers may store or process data outside {LEGAL.country}.
        </p>
      </Section>
      <Section heading="Why we use your data">
        <p>
          We use it to sign you in, create and save your decks, apply usage limits, fix errors and
          protect the service from misuse. We do not sell your personal data.
        </p>
      </Section>
      <Section heading="Uploaded material and AI providers">
        <p>
          Text from your uploaded material and links, your intake answers and your prompts are sent
          to Google Gemini and NVIDIA NIM to create embeddings, outlines and slides. Those providers
          handle it under their own terms, which for free API tiers may allow them to use it to
          improve their services. Do not upload confidential material or other people&apos;s personal
          information. If you add your own API key, requests use your provider account and its terms.
        </p>
        <p>
          Image searches send search words to providers such as Wikimedia Commons, Unsplash, Pexels,
          Pixabay or Google Images through SerpApi.
        </p>
      </Section>
      <Section heading="API keys">
        <p>
          A personal API key is stored encrypted on the server and used only for your requests. You
          can remove it at any time in Settings.
        </p>
      </Section>
      <Section heading="Usage limits, activity records and administrators">
        <p>
          We count daily actions to apply usage limits and record events such as sign-in,
          generation, export and errors. These records do not contain your document text, prompts or
          keys. Administrators can see your name, email, project titles, counts and usage, and can
          limit, pause or remove accounts that misuse the service. Activity records are kept for 30
          days by default; an administrator can change that period.
        </p>
      </Section>
      <Section heading="Cookies and Google advertising">
        <p>
          The site uses browser storage for sign-in and your appearance choice. Public guide and
          sample deck pages may show Google AdSense advertising. Third-party vendors, including
          Google, use cookies to serve ads based on your earlier visits to this and other sites. You
          can turn off personalised ads in{" "}
          <External href="https://adssettings.google.com">Google Ads Settings</External>, or read{" "}
          <External href="https://policies.google.com/technologies/partner-sites">
            how Google uses data from sites that use its services
          </External>
          . Visitors in the EEA, the UK and Switzerland are asked for consent. No ads are placed on
          signed-in project screens.
        </p>
      </Section>
      <Section heading="Keeping and deleting your data">
        <p>
          Your projects are kept until you delete them or your account is removed. Deleting a
          project from the Projects page removes its sources, outlines, slides and stored images.
        </p>
        <p>
          To see, correct or delete your account data, email {email}. You can also send privacy
          complaints to that address.
        </p>
      </Section>
      <Section heading="Children">
        <p>The service is for teachers and is not directed at children under 13.</p>
      </Section>
      <Section heading="Changes and contact">
        <p>
          We will post changes on this page with a new effective date. Contact {LEGAL.operator} at{" "}
          {email} or through the{" "}
          <Link href="/contact" className="underline underline-offset-4">
            contact page
          </Link>
          .
        </p>
      </Section>
    </PageShell>
  );
}

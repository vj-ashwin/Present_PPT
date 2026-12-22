// Review with a professional before publishing.
// Replace every [PLACEHOLDER] and confirm each statement matches how you run the service.
import Link from "next/link";
import { PageShell, Section } from "@/components/public/page-shell";
import { publicMetadata } from "@/lib/public/metadata";
import { getContactEmail } from "@/lib/public/site";

export const metadata = publicMetadata({
  title: "Privacy policy",
  description: "What Present_PPT collects, how it is used and how to delete it.",
  path: "/privacy-policy",
});

export default function PrivacyPolicyPage() {
  const email = getContactEmail() ?? "[CONTACT EMAIL]";
  return (
    <PageShell
      title="Privacy policy"
      intro="Last updated: [DATE]. Operated by [OPERATOR NAME], [COUNTRY]."
    >
      <Section heading="Sign-in and account data">
        <p>
          You sign in with Google through Firebase Authentication. We receive your name, email
          address and account identifier. Your projects, sources, outlines and slides are stored in
          Google Firestore. Slide images are stored in Supabase Storage. The site is hosted on
          Vercel, which processes standard request data such as IP address.
        </p>
      </Section>
      <Section heading="Uploaded material and AI providers">
        <p>
          Text from your uploaded material, your intake answers and your prompts are sent to Google
          Gemini and NVIDIA NIM to create embeddings, outlines and slides. If you add your own API
          key, your requests use your own provider account and its terms apply. Image searches send
          search words to image providers such as Wikimedia Commons, Unsplash, Pexels, Pixabay or
          Google Images through SerpApi.
        </p>
      </Section>
      <Section heading="API keys">
        <p>
          A personal API key is stored encrypted on the server and used only for your requests. You
          can remove it at any time in Settings.
        </p>
      </Section>
      <Section heading="Usage limits and activity records">
        <p>
          We count daily actions to apply usage limits, and we record events such as sign-in,
          generation, export and errors. These records do not contain your document text, prompts or
          keys. Administrators can see your name, email, project titles, counts and usage. They can
          pause or remove accounts that misuse the service. Activity records are kept for [30] days.
        </p>
      </Section>
      <Section heading="Cookies and Google advertising">
        <p>
          The site uses browser storage for sign-in and your appearance choice. Public pages such as
          guides may show Google AdSense advertising. Google and its partners may use cookies to
          serve personalised ads based on your visits to this and other sites. You can manage this in{" "}
          <a
            href="https://adssettings.google.com"
            className="underline underline-offset-4"
            rel="noreferrer"
            target="_blank"
          >
            Google Ads Settings
          </a>
          . Visitors in the EEA, the UK and Switzerland will be asked for consent. No ads are shown
          on signed-in project screens.
        </p>
      </Section>
      <Section heading="Deleting your data">
        <p>
          Deleting a project from the Projects page removes its sources, outlines, slides and stored
          images. To delete your whole account and remaining records, email {email}.
        </p>
      </Section>
      <Section heading="Children">
        <p>The service is for teachers and is not directed at children under 13.</p>
      </Section>
      <Section heading="Contact">
        <p>
          Email {email} or see the{" "}
          <Link href="/contact" className="underline underline-offset-4">
            contact page
          </Link>
          .
        </p>
      </Section>
    </PageShell>
  );
}

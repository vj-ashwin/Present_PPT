import "server-only";

export const ADMIN_EMAILS = [
  "ashwinvjkgi@gmail.com",
  "vidhiyavjv@gmail.com",
];

function mergeAdminEmails(extra: string | undefined): string[] {
  const envEmails = (extra ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  return Array.from(
    new Set(
      [...ADMIN_EMAILS, ...envEmails].map((email) => email.trim().toLowerCase()),
    ),
  );
}

const verifiedAdminEmails = mergeAdminEmails(process.env.ADMIN_EMAILS);

export function isAdminEmail(email?: string | null): boolean {
  const normalized = email?.trim().toLowerCase();
  return Boolean(normalized && verifiedAdminEmails.includes(normalized));
}

/** First configured admin, shown to blocked users as a contact address. */
export function primaryAdminEmail(): string | null {
  return verifiedAdminEmails[0] ?? null;
}

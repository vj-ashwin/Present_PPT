import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

/** v1: SHA-256 key, not tied to a user. v2: HKDF key, user ID authenticated. */
const CURRENT_KEY_VERSION = 2;

/**
 * Newest first. New values use the first entry; older entries only decrypt, so
 * KEY_ENCRYPTION_SECRET can be introduced or rotated without losing saved keys.
 */
function secretCandidates(): string[] {
  const candidates = [
    process.env.KEY_ENCRYPTION_SECRET,
    process.env.KEY_ENCRYPTION_SECRET_PREVIOUS,
    process.env.FIREBASE_ADMIN_PRIVATE_KEY,
  ]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));

  if (candidates.length === 0) {
    throw new Error(
      "BYOK encryption is unavailable: set KEY_ENCRYPTION_SECRET or FIREBASE_ADMIN_PRIVATE_KEY.",
    );
  }
  return [...new Set(candidates)];
}

function deriveKey(secret: string, version: number): Buffer {
  if (version === 1) return createHash("sha256").update(secret).digest();
  return Buffer.from(
    hkdfSync("sha256", secret, "present-ppt", "byok-credentials-v2", 32),
  );
}

export function encryptSecret(rawValue: string, uid: string): EncryptedSecret {
  const iv = randomBytes(12);
  const key = deriveKey(secretCandidates()[0], CURRENT_KEY_VERSION);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(uid, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(rawValue, "utf8"),
    cipher.final(),
  ]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    keyVersion: CURRENT_KEY_VERSION,
  };
}

function decryptWith(
  secret: EncryptedSecret,
  uid: string,
  material: string,
): string {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    deriveKey(material, secret.keyVersion),
    Buffer.from(secret.iv, "base64"),
  );
  if (secret.keyVersion >= 2) decipher.setAAD(Buffer.from(uid, "utf8"));
  decipher.setAuthTag(Buffer.from(secret.authTag, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(secret.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function decryptSecret(secret: EncryptedSecret, uid: string): string {
  let lastError: unknown;
  for (const material of secretCandidates()) {
    try {
      return decryptWith(secret, uid, material);
    } catch (error) {
      // GCM authentication fails for the wrong key, so try the next one.
      lastError = error;
    }
  }
  throw lastError;
}

export function maskApiKey(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "";
  return `••••${trimmed.slice(-4)}`;
}

export function isEncryptedSecret(value: unknown): value is EncryptedSecret {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.ciphertext === "string" &&
    typeof candidate.iv === "string" &&
    typeof candidate.authTag === "string" &&
    typeof candidate.keyVersion === "number"
  );
}

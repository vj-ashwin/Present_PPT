import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

function secretMaterial(): string {
  const secret =
    process.env.KEY_ENCRYPTION_SECRET?.trim() ||
    process.env.FIREBASE_ADMIN_PRIVATE_KEY?.trim();

  if (!secret) {
    throw new Error(
      "BYOK encryption is unavailable: set KEY_ENCRYPTION_SECRET or FIREBASE_ADMIN_PRIVATE_KEY.",
    );
  }
  return secret;
}

export function deriveEncryptionKey(): Buffer {
  return createHash("sha256").update(secretMaterial()).digest();
}

export function encryptSecret(rawValue: string): EncryptedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(rawValue, "utf8"),
    cipher.final(),
  ]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    keyVersion: 1,
  };
}

export function decryptSecret(secret: EncryptedSecret): string {
  const iv = Buffer.from(secret.iv, "base64");
  const ciphertext = Buffer.from(secret.ciphertext, "base64");
  const authTag = Buffer.from(secret.authTag, "base64");
  const decipher = createDecipheriv("aes-256-gcm", deriveEncryptionKey(), iv);
  decipher.setAuthTag(authTag);

  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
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

import "server-only";

import { getAdminDb } from "@/lib/firebase/admin";
import {
  decryptSecret,
  isEncryptedSecret,
  type EncryptedSecret,
} from "@/lib/security/crypto";

export interface ByokCredentials {
  geminiApiKey?: EncryptedSecret;
  nvidiaApiKey?: EncryptedSecret;
  keyVersion?: number;
  updatedAt?: unknown;
}

export async function loadByokKeys(
  uid: string,
): Promise<{ geminiApiKey?: string; nvidiaApiKey?: string }> {
  const snapshot = await getAdminDb()
    .collection("users")
    .doc(uid)
    .collection("settings")
    .doc("credentials")
    .get();
  const credentials = (snapshot.data() ?? {}) as ByokCredentials;
  const keys: { geminiApiKey?: string; nvidiaApiKey?: string } = {};

  if (isEncryptedSecret(credentials.geminiApiKey)) {
    try {
      keys.geminiApiKey = decryptSecret(credentials.geminiApiKey, uid);
    } catch {
      // Invalid or rotated credentials fall back to server limits.
    }
  }

  if (isEncryptedSecret(credentials.nvidiaApiKey)) {
    try {
      keys.nvidiaApiKey = decryptSecret(credentials.nvidiaApiKey, uid);
    } catch {
      // Invalid or rotated credentials fall back to server limits.
    }
  }

  return keys;
}

export async function hasByokKey(uid: string): Promise<boolean> {
  const keys = await loadByokKeys(uid);
  return Boolean(keys.geminiApiKey || keys.nvidiaApiKey);
}

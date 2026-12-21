import { getAccessNotice } from "@/lib/admin/access";
import { NextResponse, type NextRequest } from "next/server";
import {
  ApiError,
  errorResponse,
  requireVerifiedToken,
} from "@/lib/firebase/api-auth";
import { getQuotaStatus } from "@/lib/auth/quota";
import { getAdminDb } from "@/lib/firebase/admin";
import { testByokKey } from "@/lib/auth/key-test";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  maskApiKey,
  type EncryptedSecret,
} from "@/lib/security/crypto";

interface ByokCredentials {
  geminiApiKey?: EncryptedSecret;
  nvidiaApiKey?: EncryptedSecret;
  keyVersion?: number;
  updatedAt?: unknown;
}

function credentialRef(uid: string) {
  return getAdminDb()
    .collection("users")
    .doc(uid)
    .collection("settings")
    .doc("credentials");
}

async function loadCredentials(uid: string): Promise<ByokCredentials> {
  const snapshot = await credentialRef(uid).get();
  return (snapshot.data() ?? {}) as ByokCredentials;
}

export async function hasByokKey(uid: string): Promise<boolean> {
  const credentials = await loadCredentials(uid);
  return (
    isEncryptedSecret(credentials.geminiApiKey) ||
    isEncryptedSecret(credentials.nvidiaApiKey)
  );
}

export async function loadByokKeys(
  uid: string,
): Promise<{ geminiApiKey?: string; nvidiaApiKey?: string }> {
  const credentials = await loadCredentials(uid);
  const keys: { geminiApiKey?: string; nvidiaApiKey?: string } = {};

  if (isEncryptedSecret(credentials.geminiApiKey)) {
    try {
      keys.geminiApiKey = decryptSecret(credentials.geminiApiKey);
    } catch {
      // An invalid/rotated credential is not usable and falls back to server limits.
    }
  }
  if (isEncryptedSecret(credentials.nvidiaApiKey)) {
    try {
      keys.nvidiaApiKey = decryptSecret(credentials.nvidiaApiKey);
    } catch {
      // An invalid/rotated credential is not usable and falls back to server limits.
    }
  }

  return keys;
}

export async function GET(request: NextRequest) {
  try {
    const token = await requireVerifiedToken(request);
    const quota = await getQuotaStatus(token.uid, token);
    const credentials = await loadCredentials(token.uid);

    let geminiApiKey = "";
    let nvidiaApiKey = "";
    if (isEncryptedSecret(credentials.geminiApiKey)) {
      try {
        geminiApiKey = decryptSecret(credentials.geminiApiKey);
      } catch {
        geminiApiKey = "";
      }
    }
    if (isEncryptedSecret(credentials.nvidiaApiKey)) {
      try {
        nvidiaApiKey = decryptSecret(credentials.nvidiaApiKey);
      } catch {
        nvidiaApiKey = "";
      }
    }

    const role = token.email_verified === true && quota.role === "Admin"
      ? "admin"
      : geminiApiKey || nvidiaApiKey
        ? "byok"
        : "free";

    return NextResponse.json(
      {
        role,
        email: token.email ?? null,
        usageToday: quota.usage,
        limits: {
          resetZone: quota.resetZone,
          remaining: quota.remaining,
          configured: quota.limits,
        },
        // Per-tier key status is shown to admins only; it never includes a key.
        hasGeminiKey: Boolean(geminiApiKey),
        maskedGeminiKey: geminiApiKey ? maskApiKey(geminiApiKey) : null,
        hasNvidiaKey: Boolean(nvidiaApiKey),
        maskedNvidiaKey: nvidiaApiKey ? maskApiKey(nvidiaApiKey) : null,
        profile: {
          uid: token.uid,
          name: token.name ?? null,
          email: token.email ?? null,
          emailVerified: token.email_verified === true,
        },
        quota,
        accessNotice: await getAccessNotice(token.uid, {
          isAdmin: role === "admin",
          hasOwnKey: role === "byok",
          email: token.email,
        }),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const token = await requireVerifiedToken(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const provider = payload.provider;
    const apiKey = typeof payload.apiKey === "string" ? payload.apiKey.trim() : "";

    if (provider !== "gemini" && provider !== "nvidia") {
      throw new ApiError("provider must be 'gemini' or 'nvidia'.", 400);
    }
    if (!apiKey) {
      throw new ApiError("apiKey is required.", 400);
    }

    const valid = await testByokKey(provider, apiKey);
    if (!valid) {
      throw new ApiError(
        `The ${provider === "gemini" ? "Gemini" : "NVIDIA"} API key was rejected. Check the key and try again.`,
        422,
      );
    }

    const ref = credentialRef(token.uid);
    const current = await loadCredentials(token.uid);
    const field = provider === "gemini" ? "geminiApiKey" : "nvidiaApiKey";

    await ref.set(
      {
        ...current,
        [field]: encryptSecret(apiKey),
        keyVersion: 1,
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );

    return NextResponse.json({
      valid: true,
      provider,
      hasKey: true,
      maskedKey: maskApiKey(apiKey),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const token = await requireVerifiedToken(request);
    await credentialRef(token.uid).delete();
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return errorResponse(error);
  }
}

import "server-only";

import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
} from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getStorage, type Storage } from "firebase-admin/storage";

function readPrivateKey(): string | undefined {
  const raw =
    process.env.FIREBASE_ADMIN_PRIVATE_KEY ?? process.env.FIREBASE_PRIVATE_KEY;

  if (!raw) {
    return undefined;
  }

  return raw
    .replace(/\\n/g, "\n")
    .replace(/^["']|["']$/g, "")
    .trim();
}

function readAdminApp(): App {
  const [existing] = getApps();
  if (existing) {
    return existing;
  }

  const projectId =
    process.env.FIREBASE_ADMIN_PROJECT_ID ?? process.env.FIREBASE_PROJECT_ID;
  const clientEmail =
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL ?? process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = readPrivateKey();

  if (projectId && clientEmail && privateKey) {
    return initializeApp({
      credential: cert({ projectId, clientEmail, privateKey }),
      projectId,
    });
  }

  // Local development can fall back to Application Default Credentials
  // (GOOGLE_APPLICATION_CREDENTIALS or `gcloud auth application-default login`).
  return initializeApp({ credential: applicationDefault(), projectId });
}

let cachedApp: App | undefined;

export function getAdminApp(): App {
  if (cachedApp) {
    return cachedApp;
  }

  cachedApp = readAdminApp();
  return cachedApp;
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

export function getAdminDb(): Firestore {
  return getFirestore(getAdminApp());
}

export function getAdminStorage(): Storage {
  return getStorage(getAdminApp());
}

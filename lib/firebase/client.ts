import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  getFirestore,
  type Firestore,
} from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";

function requireEnv(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(
      `Missing Firebase client environment variable: ${name}. ` +
        "Copy .env.example to .env.local and fill in the Firebase web config.",
    );
  }
  return value;
}

function readFirebaseConfig(): FirebaseOptions {
  return {
    apiKey: requireEnv("NEXT_PUBLIC_FIREBASE_API_KEY", process.env.NEXT_PUBLIC_FIREBASE_API_KEY),
    authDomain: requireEnv(
      "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
      process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    ),
    projectId: requireEnv(
      "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    ),
    storageBucket: requireEnv(
      "NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET",
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    ),
    messagingSenderId: requireEnv(
      "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID",
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    ),
    appId: requireEnv("NEXT_PUBLIC_FIREBASE_APP_ID", process.env.NEXT_PUBLIC_FIREBASE_APP_ID),
  };
}

let cachedApp: FirebaseApp | undefined;

export function getFirebaseApp(): FirebaseApp {
  if (cachedApp) {
    return cachedApp;
  }

  cachedApp = getApps().length > 0 ? getApp() : initializeApp(readFirebaseConfig());
  return cachedApp;
}

// Set only by the signed-in browser tests. Next.js inlines these at build time.
const AUTH_EMULATOR = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST;
const FIRESTORE_EMULATOR = process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST;

let cachedAuth: Auth | undefined;
let cachedDb: Firestore | undefined;

export function getFirebaseAuth(): Auth {
  if (!cachedAuth) {
    const auth = getAuth(getFirebaseApp());
    if (AUTH_EMULATOR) {
      connectAuthEmulator(auth, `http://${AUTH_EMULATOR}`, {
        disableWarnings: true,
      });
    }
    cachedAuth = auth;
  }
  return cachedAuth;
}

export function getFirebaseDb(): Firestore {
  if (!cachedDb) {
    const db = getFirestore(getFirebaseApp());
    if (FIRESTORE_EMULATOR) {
      const [host = "127.0.0.1", port] = FIRESTORE_EMULATOR.split(":");
      connectFirestoreEmulator(db, host, Number(port));
    }
    cachedDb = db;
  }
  return cachedDb;
}

export function getFirebaseStorage(): FirebaseStorage {
  return getStorage(getFirebaseApp());
}

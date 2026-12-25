/**
 * Runs the signed-in browser tests against local Firebase emulators.
 *
 * Every real credential is blanked, so nothing here can reach the live project
 * or spend provider quota. Needs Java for the Firestore emulator.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PROJECT = "demo-present-ppt";
const AUTH = "127.0.0.1:9099";
const FIRESTORE = "127.0.0.1:8080";

const blanked = Object.fromEntries(
  readFileSync(".env.example", "utf8")
    .split(/\r?\n/)
    .map((line) => /^#?\s*([A-Za-z][A-Za-z0-9_]+)=/.exec(line)?.[1])
    .filter(Boolean)
    .map((name) => [name, ""]),
);

const env = {
  ...process.env,
  ...blanked,
  NEXT_PUBLIC_FIREBASE_API_KEY: "demo-key",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: `${PROJECT}.firebaseapp.com`,
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: PROJECT,
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: `${PROJECT}.firebasestorage.app`,
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "1",
  NEXT_PUBLIC_FIREBASE_APP_ID: "1:1:web:1",
  NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: AUTH,
  NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: FIRESTORE,
  FIREBASE_ADMIN_PROJECT_ID: PROJECT,
  FIREBASE_AUTH_EMULATOR_HOST: AUTH,
  FIRESTORE_EMULATOR_HOST: FIRESTORE,
  GCLOUD_PROJECT: PROJECT,
  // Skips a slow search for Google Cloud credentials.
  METADATA_SERVER_DETECTION: "none",
  // A Playwright web server started by another run must not be reused.
  CI: "1",
};

const run = (command) => {
  const { status } = spawnSync(command, { env, shell: true, stdio: "inherit" });
  if (status !== 0) process.exit(status ?? 1);
};

run("npm run build");
run(
  `npx --yes firebase-tools@16 emulators:exec --only auth,firestore --project ${PROJECT} "npx playwright test signed-in"`,
);

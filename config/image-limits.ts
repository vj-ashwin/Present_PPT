import { nonNegativeIntEnv } from "./limits";

/** Abuse limits for slide images. Uploads are not AI calls and use no AI quota. */
export const MAX_IMAGE_UPLOADS_PER_DAY = nonNegativeIntEnv(
  "MAX_IMAGE_UPLOADS_PER_DAY",
  50,
);
export const MAX_PROJECT_IMAGE_BYTES = nonNegativeIntEnv(
  "MAX_PROJECT_IMAGE_BYTES",
  50 * 1024 * 1024,
);
/** Vercel serverless request bodies are capped near 4.5 MB; stay below it. */
export const MAX_IMAGE_UPLOAD_BYTES = 4 * 1024 * 1024;

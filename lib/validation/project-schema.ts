import { z } from "zod";

/**
 * Validated body for POST /api/projects. Firestore generates the document ID;
 * the client supplies only the fields the teacher can edit.
 */
export const createProjectRequestSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required.")
    .max(100, "Title must be under 100 characters."),
  subject: z
    .string()
    .trim()
    .min(1, "Subject is required.")
    .max(100, "Subject must be under 100 characters."),
  durationMinutes: z.coerce
    .number()
    .int("Duration must be a whole number of minutes.")
    .min(5, "Duration must be at least 5 minutes.")
    .max(600, "Duration must be 600 minutes or less."),
});

export type CreateProjectRequest = z.infer<typeof createProjectRequestSchema>;

import { z } from "zod";

export const reasonSchema = z
  .string()
  .trim()
  .min(3, "A reason of at least 3 characters is required.")
  .max(300);

const limitValue = z.number().int().min(0).max(1000);
const limitsPatch = z
  .object({
    ppt: limitValue.nullable().optional(),
    outline: limitValue.nullable().optional(),
    source: limitValue.nullable().optional(),
    regen: limitValue.nullable().optional(),
  })
  .strict();

export const userActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("block"), reason: reasonSchema, hours: z.number().int().min(1).max(24 * 365).nullable() }),
  z.object({ action: z.literal("unblock"), reason: reasonSchema }),
  z.object({ action: z.literal("suspend"), reason: reasonSchema }),
  z.object({ action: z.literal("unsuspend"), reason: reasonSchema }),
  z.object({ action: z.literal("signOut"), reason: reasonSchema }),
  z.object({ action: z.literal("setLimits"), reason: reasonSchema, limits: limitsPatch }),
  z.object({ action: z.literal("setOwnKeyOnly"), reason: reasonSchema, value: z.boolean() }),
  z.object({ action: z.literal("grantCredits"), reason: reasonSchema, credits: limitsPatch }),
  z.object({ action: z.literal("resetToday"), reason: reasonSchema }),
  z.object({ action: z.literal("removeApiKey"), reason: reasonSchema }),
  z.object({ action: z.literal("deleteData"), reason: reasonSchema, confirmEmail: z.string().trim().min(3) }),
  z.object({ action: z.literal("removeUser"), reason: reasonSchema, confirmEmail: z.string().trim().min(3) }),
]);
export type UserActionInput = z.infer<typeof userActionSchema>;

export const globalActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("updateSettings"),
    reason: reasonSchema,
    pauseFreeGeneration: z.boolean().optional(),
    maintenanceMessage: z.string().trim().max(300).nullable().optional(),
    logRetentionDays: z.number().int().min(1).max(365).optional(),
    limits: limitsPatch.optional(),
    globalDailyCap: z.number().int().min(0).max(1_000_000).nullable().optional(),
    denylist: z.array(z.string().trim().toLowerCase().min(3).max(200)).max(200).optional(),
  }),
  z.object({
    action: z.literal("applyRetention"),
    reason: reasonSchema,
    cursor: z.number().int().positive().optional(),
  }),
  z.object({
    action: z.literal("clearTierCooldown"),
    reason: reasonSchema,
    tier: z.enum(["T1", "T2", "T3"]),
    provider: z.enum(["gemini", "nvidia"]),
  }),
]);
export type GlobalActionInput = z.infer<typeof globalActionSchema>;
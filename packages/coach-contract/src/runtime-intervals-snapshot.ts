import { z } from "zod";

export const RuntimeIntervalsSnapshotSchema = z
  .object({
    athlete_id: z.string().max(512),
    credential_configured: z.boolean(),
    credential_verification_pending: z.boolean().optional(),
    credential_rejected: z.boolean().optional(),
    credential_checked: z.boolean().optional(),
    managedByEnvironment: z.object({ athleteId: z.boolean() }).strict(),
  })
  .strict();

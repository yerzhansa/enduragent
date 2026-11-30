import { z } from "zod";

export const CanonicalActivityIdSchema = z.string().regex(/^[0-9a-f]{64}$/);

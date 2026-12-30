import { z } from "zod";
import { UnusableKeyFolderSchema } from "./key-folder.js";

export const FREE_COACH_PROVIDER = "enduragent-free" as const;

const ModelId = z.string().min(1).max(256);
const WholeCredits = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const CreditsPerUsd = z.number().positive().max(1_000_000);
const FreeGrants = z.enum(["open", "paused"]);
const Key = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[\x21-\x7e]+$/u);

export const BuyCreditsPlacementSchema = z.enum([
  "settings",
  "low_credits_notice",
  "exhausted_card",
]);
export type BuyCreditsPlacement = z.infer<typeof BuyCreditsPlacementSchema>;

const LOOPBACK_ORIGIN = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/u;

export function isLoopbackCreditsOrigin(value: string): boolean {
  const port = LOOPBACK_ORIGIN.exec(value)?.[1];
  return port !== undefined && Number(port) <= 65_535;
}

export const FreeCoachCreditsOriginSchema = z
  .string()
  .refine(isLoopbackCreditsOrigin, "a loopback origin with a port and no path")
  .nullable();
export type FreeCoachCreditsOrigin = z.infer<typeof FreeCoachCreditsOriginSchema>;

export const FreeCoachCatalogAnswerSchema = z.object({
  model: ModelId,
  creditsPerUsd: CreditsPerUsd,
  starterCredits: WholeCredits,
  freeGrants: FreeGrants,
});
export type FreeCoachCatalogAnswer = z.infer<typeof FreeCoachCatalogAnswerSchema>;

export const FreeCoachGrantAnswerSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.enum(["granted", "rotated"]),
    key: Key,
    model: ModelId,
    creditsPerUsd: CreditsPerUsd,
    remainingCredits: WholeCredits,
  }),
  z.object({ status: z.literal("noCredits"), model: ModelId, remainingCredits: WholeCredits }),
]);
export type FreeCoachGrantAnswer = z.infer<typeof FreeCoachGrantAnswerSchema>;

export const FreeCoachEraseAnswerSchema = z.object({ status: z.literal("erased") });
export type FreeCoachEraseAnswer = z.infer<typeof FreeCoachEraseAnswerSchema>;

export const FREE_COACH_CREDITS_ERROR_STATUS = {
  invalid_request: 400,
  google_auth_failed: 401,
  unauthorized: 401,
  rate_limited: 429,
  grants_paused: 503,
  unavailable: 503,
} as const;

export const FreeCoachCreditsErrorCodeSchema = z.enum([
  "invalid_request",
  "google_auth_failed",
  "unauthorized",
  "rate_limited",
  "grants_paused",
  "unavailable",
]);
export type FreeCoachCreditsErrorCode = z.infer<typeof FreeCoachCreditsErrorCodeSchema>;

export const FreeCoachCreditsErrorSchema = z.object({ error: FreeCoachCreditsErrorCodeSchema });

export const FreeCoachCatalogSchema = z
  .object({ model: ModelId, starterCredits: WholeCredits, freeGrants: FreeGrants })
  .strict();
export type FreeCoachCatalog = z.infer<typeof FreeCoachCatalogSchema>;

export const FreeCoachRecordSchema = z
  .object({
    version: z.literal(1),
    usedBefore: z.boolean(),
    selectedWithoutKey: z.boolean(),
    creditsPerUsd: CreditsPerUsd.nullable(),
    catalog: FreeCoachCatalogSchema.nullable(),
    balance: z
      .object({
        credits: WholeCredits,
        at: z.string().datetime(),
        source: z.enum(["read", "grant", "reply"]),
      })
      .strict()
      .nullable(),
    stale: z.boolean(),
    confirmedOut: z.object({ threshold: WholeCredits }).strict().nullable(),
    otherDevice: z.boolean(),
    markers: z.object({ low: z.boolean(), exhausted: z.boolean() }).strict(),
  })
  .strict();
export type FreeCoachRecord = z.infer<typeof FreeCoachRecordSchema>;

export const FreeCoachStateSchema = z.enum([
  "signed-out",
  "signing-in",
  "paused",
  "connected",
  "low",
  "out-of-credits",
  "other-device",
  "deleting",
]);
export type FreeCoachState = z.infer<typeof FreeCoachStateSchema>;

export const FreeCoachSignInPhaseSchema = z.enum(["waiting-for-browser", "completing-sign-in"]);
export type FreeCoachSignInPhase = z.infer<typeof FreeCoachSignInPhaseSchema>;

export const FreeCoachErasePhaseSchema = z.enum([
  "erase-with-key",
  "google-for-erase",
  "erase-with-code",
]);
export type FreeCoachErasePhase = z.infer<typeof FreeCoachErasePhaseSchema>;

export const FreeCoachKeySaveRefusalSchema = z.enum([
  "invalid-input",
  "encryption-unavailable",
  "unsafe-backend",
  "storage-failed",
  "runtime-unavailable",
  "training-account-mismatch",
  "storage-uncertain",
  ...UnusableKeyFolderSchema.options,
]);
export type FreeCoachKeySaveRefusal = z.infer<typeof FreeCoachKeySaveRefusalSchema>;

const FreeCoachSignInFailureSchema = z.discriminatedUnion("reason", [
  z
    .object({
      kind: z.literal("sign-in"),
      reason: z.enum(["not-finished", "not-switched", "failed", "rate-limited", "unavailable"]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("sign-in"),
      reason: z.literal("not-saved"),
      refusal: FreeCoachKeySaveRefusalSchema,
    })
    .strict(),
]);

export const FreeCoachFailureSchema = z.discriminatedUnion("kind", [
  FreeCoachSignInFailureSchema,
  z.object({ kind: z.literal("delete") }).strict(),
  z.object({ kind: z.literal("no-credits") }).strict(),
]);
export type FreeCoachFailure = z.infer<typeof FreeCoachFailureSchema>;

export const FreeCoachViewSchema = z
  .object({
    state: FreeCoachStateSchema,
    selected: z.boolean(),
    credits: WholeCredits.nullable(),
    stale: z.boolean(),
    keyStored: z.boolean(),
    usedBefore: z.boolean(),
    catalog: FreeCoachCatalogSchema.nullable(),
    signIn: z.object({ phase: FreeCoachSignInPhaseSchema }).strict().nullable(),
    erase: z.object({ phase: FreeCoachErasePhaseSchema }).strict().nullable(),
    modelUpdate: z.enum(["applying", "failed"]).nullable(),
    lastFailure: FreeCoachFailureSchema.nullable(),
  })
  .strict();
export type FreeCoachView = z.infer<typeof FreeCoachViewSchema>;

export const FreeCoachSignInOutcomeSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.enum(["granted", "rotated"]),
      remainingCredits: WholeCredits,
      creditsPerUsd: CreditsPerUsd,
    })
    .strict(),
  z
    .object({
      status: z.enum([
        "noCredits",
        "noCreditsKept",
        "noCreditsUnchanged",
        "paused",
        "canceled",
        "not-finished",
        "not-switched",
        "failed",
        "rate-limited",
        "unavailable",
      ]),
    })
    .strict(),
  z.object({ status: z.literal("not-saved"), refusal: FreeCoachKeySaveRefusalSchema }).strict(),
]);
export type FreeCoachSignInOutcome = z.infer<typeof FreeCoachSignInOutcomeSchema>;

const Bare = <Kind extends string>(kind: Kind) => z.object({ kind: z.literal(kind) }).strict();

export const FreeCoachWindowEventSchema = z.discriminatedUnion("kind", [Bare("focus")]);
export type FreeCoachWindowEvent = z.infer<typeof FreeCoachWindowEventSchema>;

export const FreeCoachMainEventSchema = z.discriminatedUnion("kind", [
  Bare("sign-in-started"),
  z.object({ kind: z.literal("sign-in-phase"), phase: FreeCoachSignInPhaseSchema }).strict(),
  z.object({ kind: z.literal("sign-in-ended"), outcome: FreeCoachSignInOutcomeSchema }).strict(),
  Bare("delete-started"),
  z.object({ kind: z.literal("delete-phase"), phase: FreeCoachErasePhaseSchema }).strict(),
  z
    .object({
      kind: z.literal("delete-ended"),
      outcome: z.enum(["erased", "failed", "canceled"]),
    })
    .strict(),
  Bare("switch-committed"),
  Bare("signed-out"),
  Bare("key-lost"),
  z
    .object({
      kind: z.literal("catalog"),
      ...FreeCoachCatalogAnswerSchema.shape,
      creditsOrigin: FreeCoachCreditsOriginSchema,
    })
    .strict(),
]);
export type FreeCoachMainEvent = z.infer<typeof FreeCoachMainEventSchema>;

export const FreeCoachEventSchema = z.discriminatedUnion("kind", [
  ...FreeCoachWindowEventSchema.options,
  ...FreeCoachMainEventSchema.options,
]);
export type FreeCoachEvent = z.infer<typeof FreeCoachEventSchema>;

export const FREE_COACH_SIGN_IN_LINE_CREDITS = 2;

export type FreeCoachCreditAnswer = "used-up" | "not-enough" | "unavailable";
export type FreeCoachModelAnswer = "changed" | "unchanged";
export type FreeCoachBlockedHold = "billing" | "auth" | "model";

export interface FreeCoachPort {
  paymentRequired(request: { readonly promptTokens: number }): Promise<FreeCoachCreditAnswer>;
  modelFailed(request: { readonly model: string }): Promise<FreeCoachModelAnswer>;
  keyRefused(refusal: { readonly key: string }): void;
  replyFinished(reply: { readonly costUsd: number | undefined }): void;
  blockedHold(): FreeCoachBlockedHold | null;
}

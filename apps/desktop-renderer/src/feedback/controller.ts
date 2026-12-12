import { prepareFeedbackText } from "@enduragent/coach-contract";

export type FeedbackOutcome = "sent" | "too-long" | "failed";

export async function sendFeedback(note: string): Promise<FeedbackOutcome> {
  const prepared = prepareFeedbackText(note);
  if (prepared.kind === "too-long") return "too-long";
  if (prepared.kind !== "ready") return "failed";
  try {
    const result = await window.enduragentAuth.submitAthleteFeedback({ text: prepared.text });
    return result.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

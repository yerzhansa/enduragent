import type { WorkoutChangeSets, ArmedControl, Action } from "../workout-change-sets/service.js";
import { workoutPhrasebook } from "../workout-change-sets/copy.js";
import type { WorkoutReviewDocument } from "../workout-change-sets/presentation.js";

export type WorkoutApprovalChannel = Pick<
  WorkoutChangeSets,
  "review" | "acknowledgeDelivery" | "resolve" | "discard"
>;

export function parseWorkoutCallback(data: string): Action | null {
  const match = /^wc:(approve|retry|cancel):([A-Za-z0-9_-]{16,48})$/.exec(data);
  if (match === null) return null;
  const token = match[2];
  if (token === undefined) return null;
  if (match[1] === "approve") return { kind: "approve", token };
  if (match[1] === "retry") return { kind: "retry-remaining", token };
  return { kind: "cancel", token };
}

export async function deliverWorkoutReview(input: {
  readonly approvals: WorkoutApprovalChannel;
  readonly chatId: string;
  readonly language: string;
  readonly redisplay?: boolean;
  readonly deliver: (text: string) => Promise<void>;
  readonly deliverDocument?: (document: WorkoutReviewDocument) => Promise<void>;
  readonly controls: (control: ArmedControl) => Promise<void>;
}): Promise<boolean> {
  const review = await input.approvals.review({
    chatId: input.chatId,
    language: input.language,
    redisplay: input.redisplay,
  });
  if (review === null) return false;
  if (review.presentation.kind === "cards" && input.deliverDocument !== undefined)
    await input.deliverDocument(review.presentation.document);
  else await input.deliver(review.text);
  if (review.handle === null) return true;
  const control = await input.approvals.acknowledgeDelivery({
    chatId: input.chatId,
    delivery: review.handle,
    language: input.language,
  });
  if (control !== null) await input.controls(control);
  return true;
}

export function createTerminalWorkoutApproval(input: {
  readonly approvals: WorkoutApprovalChannel;
  readonly language: () => string;
  readonly output: (text: string) => Promise<void>;
}) {
  let control: ArmedControl | null = null;
  const present = async (redisplay = false): Promise<void> => {
    let armed = false;
    const delivered = await deliverWorkoutReview({
      approvals: input.approvals,
      chatId: "cli",
      language: input.language(),
      redisplay,
      deliver: input.output,
      controls: async (next) => {
        const book = await workoutPhrasebook(input.language());
        const instruction =
          next.kind === "dismiss"
            ? book.say("workouts.approval.terminalDismissPrompt", { cancel: "cancel" })
            : book.say("workouts.approval.terminalPrompt", {
                action: next.kind === "retry" ? "retry" : "approve",
                cancel: "cancel",
              });
        await input.output(`${next.prompt}\n${instruction}`);
        control = next;
        armed = true;
      },
    });
    if (delivered && !armed) control = null;
  };
  return {
    present,
    async handle(line: string): Promise<boolean> {
      if (control === null) return false;
      const command = line.trim().toLowerCase();
      const kind =
        command === "cancel" || command === "/cancel"
          ? "cancel"
          : control.kind === "approval" && (command === "approve" || command === "/approve")
            ? "approve"
            : control.kind === "retry" && (command === "retry" || command === "/retry")
              ? "retry-remaining"
              : null;
      if (kind === null) return false;
      const token = control.token;
      control = null;
      const outcome = await input.approvals.resolve({
        chatId: "cli",
        action: { kind, token },
        language: input.language(),
      });
      await input.output(outcome.text);
      await present();
      return true;
    },
  };
}

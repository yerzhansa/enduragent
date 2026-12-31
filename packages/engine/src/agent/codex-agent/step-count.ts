import type { CodexNotification } from "./protocol.js";
import { modelMessageEnds } from "./seen-answers.js";

export class StepCount {
  finished = 0;
  private readonly endsStep: (notification: CodexNotification) => boolean;

  constructor(
    userAgent: string,
    private readonly maxSteps = Number.POSITIVE_INFINITY,
  ) {
    this.endsStep = modelMessageEnds(userAgent);
  }

  reachesLimit(notification: CodexNotification): boolean {
    if (!this.endsStep(notification)) return false;
    this.finished += 1;
    return this.finished >= this.maxSteps;
  }
}

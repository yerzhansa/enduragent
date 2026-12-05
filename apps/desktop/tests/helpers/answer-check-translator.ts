import type { PlanCreationLimitRule } from "@enduragent/coach-contract";
import type { IntentTranslationPort } from "@enduragent/engine";
import type { z } from "zod";

type IntentTranslationContext = Parameters<IntentTranslationPort["translateIntent"]>[2];

const prose = {
  title: "Did I read this right?",
  body: "Confirm this answer before I use it in your plan.",
};
const understood = (value: unknown) => ({ ...prose, outcome: "understood", value });
const ask = (title: string, body: string) => ({ outcome: "ask", title, body, value: null });
const examples: Readonly<Record<string, unknown>> = {
  ignore: {
    outcome: "skip",
    title: "Use the usual answer?",
    body: "You can use the usual answer and change it later.",
    value: null,
  },
};

export class ScriptedAnswerChecker implements IntentTranslationPort {
  readonly calls: { text: string; context: IntentTranslationContext }[] = [];
  readonly results = new Map<string, unknown>();
  failures = 0;
  private gate: Promise<void> | null = null;

  understand(text: string, value: unknown): void {
    this.results.set(text, understood(value));
  }

  understandLimits(
    text: string,
    reading: {
      readonly rules: readonly PlanCreationLimitRule[];
      readonly unmatched: readonly string[];
    },
  ): void {
    this.results.set(text, reading);
  }

  pause(): () => void {
    let release = () => {};
    this.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return () => {
      this.gate = null;
      release();
    };
  }

  async translateIntent<T>(
    text: string,
    schema: z.ZodType<T>,
    context: IntentTranslationContext,
  ): Promise<T | null> {
    this.calls.push({ text, context });
    if (this.gate !== null) await this.gate;
    if (this.failures > 0) {
      this.failures -= 1;
      return null;
    }
    let result = this.results.get(text) ?? examples[text];
    if (context.field === "change") {
      if (text === "wednesdays at most 30 minutes")
        result = understood({ kind: "weekday-duration", day: 3, minutes: 30 });
      if (text === "my ftp is 220")
        result = ask(
          "Set your FTP in intervals.icu",
          "Your FTP lives in intervals.icu; the app reads it at the next sync.",
        );
      if (text === "WHAT SHOULD I RIDE TODAY?!")
        result = understood({ kind: "choose-workout", workoutId: "candidate-1" });
      if (text === "wednesdays at most 30 minutes and my ftp is 220")
        result = ask("Which change should we make first?", "Ask for one change at a time.");
    }
    result ??= ask(
      "I could not use that answer",
      "Tell me again in a different way, with weekdays, time limits, or exact dates.",
    );
    const parsed = schema.safeParse(result);
    return parsed.success ? parsed.data : null;
  }
}

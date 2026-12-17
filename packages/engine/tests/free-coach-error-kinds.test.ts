import { readFileSync } from "node:fs";
import { AgentErrorKindSchema } from "@enduragent/coach-contract";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { describe, expect, it } from "vitest";
import { presentFreeCoachFailure } from "../src/agent/coach-agent-copy.js";
import { heldTurnFailureKind } from "../src/turn-failure-kind.js";

const book = await createPhrasebook({ tag: "en", locale: "en-GB" });

describe("Free Coach turn failure kinds", () => {
  it("adds the three Free Coach kinds", () => {
    for (const kind of [
      "free-coach-credits",
      "free-coach-other-device",
      "free-coach-unavailable",
    ]) {
      expect(AgentErrorKindSchema.options as readonly string[]).toContain(kind);
    }
  });

  it("keeps the message waiting when the credits run out or the key moved", () => {
    expect(heldTurnFailureKind("free-coach-credits")).toBe("billing");
    expect(heldTurnFailureKind("free-coach-other-device")).toBe("auth");
  });

  it("fails the reply when Free Coach is unavailable", () => {
    expect(heldTurnFailureKind("free-coach-unavailable")).toBeNull();
  });
});

describe("the Telegram answers for Free Coach", () => {
  const say = (presented: ReturnType<typeof presentFreeCoachFailure>): string => {
    if (presented === undefined) throw new Error("no Free Coach answer");
    return book.say(presented.message.key, presented.message.vars);
  };

  it("says the credits are used up, word for word", () => {
    expect(say(presentFreeCoachFailure("payment_required", { credits: "used-up" }))).toBe(
      "Your free credits are used up. Open Enduragent on your computer to choose another AI.",
    );
  });

  it("says there are not enough credits left at 1 or 2, word for word (CL-018)", () => {
    expect(say(presentFreeCoachFailure("payment_required", { credits: "not-enough" }))).toBe(
      "There aren’t enough free credits left for a reply. Open Enduragent on your computer to choose another AI.",
    );
  });

  it("says Free Coach is signed in on another device, word for word", () => {
    expect(say(presentFreeCoachFailure("auth"))).toBe(
      "Free Coach is signed in on another device. Open Enduragent on your computer to sign in again.",
    );
  });

  it("fills the product name from the code, never from the catalog text", () => {
    const english = JSON.parse(
      readFileSync(new URL("../../i18n/catalogs/en.json", import.meta.url), "utf8"),
    ) as { coach: { error: Record<string, string> } };
    for (const key of ["freeCoachCredits", "freeCoachNotEnough", "freeCoachOtherDevice"]) {
      expect([key, english.coach.error[key]]).toEqual([
        key,
        expect.stringContaining("Open {{product}} on your computer"),
      ]);
    }
  });

  it("keeps both texts out of the translated catalogs until they ship", () => {
    const flags = JSON.parse(
      readFileSync(new URL("../../i18n/src/unshipped-flags.json", import.meta.url), "utf8"),
    ) as { flags: Record<string, { prefixes: string[]; enabled: boolean }> };
    const prefixes = flags.flags["free-coach"]?.prefixes ?? [];
    for (const key of [
      "coach.error.freeCoachCredits",
      "coach.error.freeCoachNotEnough",
      "coach.error.freeCoachOtherDevice",
    ]) {
      expect(
        prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}.`)),
        key,
      ).toBe(true);
    }
    expect(flags.flags["free-coach"]?.enabled).toBe(false);
  });
});

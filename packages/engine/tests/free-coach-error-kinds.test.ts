import { readFileSync } from "node:fs";
import { AgentErrorKindSchema } from "@enduragent/coach-contract";
import { msg } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { describe, expect, it } from "vitest";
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
  it("says the credits are used up, word for word", () => {
    expect(book.say(msg("coach.error.freeCoachCredits"))).toBe(
      "Your free credits are used up. Open Enduragent on your computer to choose another AI.",
    );
  });

  it("says Free Coach is signed in on another device, word for word", () => {
    expect(book.say(msg("coach.error.freeCoachOtherDevice"))).toBe(
      "Free Coach is signed in on another device. Open Enduragent on your computer to sign in again.",
    );
  });

  it("keeps both texts out of the translated catalogs until they ship", () => {
    const flags = JSON.parse(
      readFileSync(new URL("../../i18n/src/unshipped-flags.json", import.meta.url), "utf8"),
    ) as { flags: Record<string, { prefixes: string[]; enabled: boolean }> };
    const prefixes = flags.flags["free-coach"]?.prefixes ?? [];
    for (const key of ["coach.error.freeCoachCredits", "coach.error.freeCoachOtherDevice"]) {
      expect(
        prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}.`)),
        key,
      ).toBe(true);
    }
    expect(flags.flags["free-coach"]?.enabled).toBe(false);
  });
});

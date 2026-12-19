import { readFileSync } from "node:fs";
import type { Message } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { describe, expect, it } from "vitest";
import { sentencesOf } from "../../../tools/check-ui-copy";
import {
  FREE_COACH_COPY,
  freeCoachCountCopy,
  freeCoachNoCreditsKept,
} from "../src/ui/free-coach/copy";
import {
  aiRowMessageCopy,
  aiRowTooltipCopy,
  SETUP_LANE_MENU_HINTS,
} from "../src/ui/onboarding/copy";
import { privacyNeverItems } from "../src/ui/usage/copy";
import { createOnboardingState } from "../src/onboarding/machine";

const english = JSON.parse(
  readFileSync(new URL("../../../packages/i18n/catalogs/en.json", import.meta.url), "utf8"),
) as { readonly freeCoach: Readonly<Record<string, string>> };

const FREE_COACH_ENGLISH: Readonly<Record<string, string>> = {
  accountTitle: "{{product}} account",
  aiSubtitle: "Required — choose Free Coach or your own AI",
  aiTooltipBody:
    "Sign in with Google for Free Coach, or use {{chatgpt}}, {{claudeCode}}, {{openrouter}} or an API key.",
  aiTooltipLead: "Free Coach or your own AI",
  buyCredits: "Buy credits",
  buyCreditsMessage: "Credit packs aren’t ready yet, so connect your own AI to keep coaching.",
  cantBeReached: "Free Coach can’t be reached, so try again later.",
  chooseAnotherAi: "Choose another AI",
  coachRoute: "Free Coach picks the AI for you.",
  continueWithGoogle: "Continue with Google (Free Coach)",
  creditsLeft_one: "{{count}} credit left",
  creditsLeft_other: "{{count}} credits left",
  creditsNotEnough_one: "{{count}} credit left · not enough for a reply",
  creditsNotEnough_other: "{{count}} credits left · not enough for a reply",
  creditsNotUpdated_one: "{{count}} credit left · not updated",
  creditsNotUpdated_other: "{{count}} credits left · not updated",
  deleteAccount: "Delete {{product}} account",
  deleteBusy: "Deleting…",
  deleteConfirm: "Delete account",
  deleteCopy:
    "Your free credits are erased, and this Google account gets no new ones for 24 months. Chats and Plan stay on {{computer}}.",
  deleteFailed: "The account wasn’t deleted, and nothing changed on {{computer}}.",
  deleteGoogleButton: "Continue with Google",
  deleteGoogleWait: "Finish signing in with Google in your browser to delete the account.",
  deleteTitle: "Delete your {{product}} account?",
  dismiss: "Dismiss",
  freeCoachInfo:
    "Google sign-in opens in your browser, and your chats never go to an {{product}} server.",
  freeCoachInfoLabel: "How Free Coach works",
  freeCoachRowInfo: "Your free credits stay with your Google account, even after you sign out.",
  freeCoachRowInfoLabel: "About Free Coach",
  googleWaitHint: "Finish signing in to Free Coach with Google in your browser.",
  laneHint_one: "{{count}} free credit included",
  laneHint_other: "{{count}} free credits included",
  low_one: "{{count}} free credit left.",
  low_other: "{{count}} free credits left.",
  lowInfo: "Each coach reply uses some credits, and longer conversations use more.",
  lowInfoLabel: "About free credits",
  name: "Free Coach",
  noCreditsForReply: "This Google account doesn’t have enough free credits for a reply.",
  noCreditsKept:
    "This Google account doesn’t have enough free credits for a reply, so {{provider}} stays selected.",
  notEnough: "Not enough free credits left for a reply.",
  notFinishedShort: "Sign-in was not finished.",
  notSaved: "Google sign-in worked, but {{computer}} couldn’t save your Free Coach sign-in.",
  notSwitched: "Google sign-in worked, but Free Coach couldn’t start.",
  otherDevice: "Free Coach is signed in on another device.",
  otherDeviceInfo:
    "Free Coach runs on one computer at a time, so signing in again moves your credits here.",
  otherDeviceInfoLabel: "Why Free Coach stopped on {{computer}}",
  otherDeviceRow: "Signed in on another device",
  out: "Your free credits are used up.",
  ownAi: "Or use your own AI",
  pausedInfo:
    "Free Coach still works for accounts that have credits, and new accounts can try again later.",
  pausedInfoLabel: "About paused free credits",
  pausedResult: "Free credits are paused this month.",
  pausedSubtitle: "Free credits are paused this month",
  privacyAccount: "You used Free Coach on {{computer}} before.",
  privacyDeleted: "Your {{product}} account was deleted.",
  privacyNeverName: "Your name, email or Google account",
  privacySent:
    "When free credits run low, run out or are paused, when you press Buy credits, and when you delete your {{product}} account",
  receiptNotEnough: "Coach AI: {{provider}}, not enough free credits for a reply",
  receiptOtherDevice: "Coach AI: {{provider}} signed in on another device",
  signInAgain: "Sign in again",
  signInFailed: "Google sign-in didn’t work, and nothing was saved.",
  signOut: "Sign out",
  signingInGoogle: "Signing in to Google…",
  switchAi: "Switch AI",
  tooManySignIns: "Too many sign-ins, so try again later.",
  unavailable: "Free Coach is unavailable right now.",
};

const PLURAL_PAIRS = ["creditsLeft", "creditsNotEnough", "creditsNotUpdated", "laneHint", "low"];
const LABELS = new Set([
  "accountTitle",
  "aiTooltipLead",
  "buyCredits",
  "chooseAnotherAi",
  "continueWithGoogle",
  "deleteAccount",
  "deleteBusy",
  "deleteConfirm",
  "deleteGoogleButton",
  "deleteTitle",
  "dismiss",
  "freeCoachInfoLabel",
  "freeCoachRowInfoLabel",
  "lowInfoLabel",
  "name",
  "otherDeviceInfoLabel",
  "ownAi",
  "pausedInfoLabel",
  "signInAgain",
  "signOut",
  "switchAi",
]);
const LISTS = new Set(["privacyNeverName", "privacySent"]);

const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{\{(\w+)\}\}/gu)].map(([, name]) => name ?? "").sort();

const phrasebook = await createPhrasebook({ tag: "en", locale: "en-US" });
const say = (message: Message): string => phrasebook.say(message.key, message.vars);

describe("Free Coach English copy", () => {
  it("has every board string word for word, and nothing else", () => {
    expect(english.freeCoach).toEqual(FREE_COACH_ENGLISH);
    expect(english.freeCoach).not.toHaveProperty("deleteCopy24");
    expect(english.freeCoach).not.toHaveProperty("laneHint");
    expect(english.freeCoach).not.toHaveProperty("deleteGoogleAsk");
  });

  it("pairs every count string as one and other", () => {
    for (const base of PLURAL_PAIRS) {
      const one = FREE_COACH_ENGLISH[`${base}_one`];
      const other = FREE_COACH_ENGLISH[`${base}_other`];
      expect([base, placeholders(one ?? "")]).toEqual([base, ["count"]]);
      expect([base, placeholders(other ?? "")]).toEqual([base, ["count"]]);
    }
  });

  it("keeps each helper and tooltip to one sentence and the delete text to two", () => {
    for (const [key, text] of Object.entries(FREE_COACH_ENGLISH)) {
      const sentences = sentencesOf(text);
      const words = Math.max(
        ...sentences.map((sentence) => sentence.split(/\s+/u).filter(Boolean).length),
      );
      expect([key, text.length <= 160]).toEqual([key, true]);
      if (LISTS.has(key)) continue;
      expect([key, words <= 18]).toEqual([key, true]);
      if (key === "deleteCopy") expect(sentences).toHaveLength(2);
      else expect([key, sentences.length]).toEqual([key, 1]);
      if (LABELS.has(key)) expect([key, /[.!]$/u.test(text)]).toEqual([key, false]);
    }
  });

  it("fills exactly the placeholders each string names", () => {
    const messages = [
      ...Object.entries(FREE_COACH_COPY),
      ["noCreditsKept", freeCoachNoCreditsKept("OpenRouter")] as const,
    ];
    for (const [name, message] of messages) {
      const key = message.key.replace(/^freeCoach\./u, "");
      const text = FREE_COACH_ENGLISH[key];
      expect([name, text === undefined]).toEqual([name, false]);
      expect([name, Object.keys(message.vars ?? {}).sort()]).toEqual([
        name,
        placeholders(text ?? ""),
      ]);
      expect([name, say(message).includes("{{")]).toEqual([name, false]);
    }
    const covered = new Set(
      messages.map(([, message]) => message.key.replace(/^freeCoach\./u, "")),
    );
    const singular = Object.keys(FREE_COACH_ENGLISH).filter((key) => !/_(one|other)$/u.test(key));
    expect(singular.filter((key) => !covered.has(key))).toEqual([]);
  });

  it("renders the product, computer, provider and count", () => {
    expect(say(FREE_COACH_COPY.deleteAccount)).toBe("Delete Enduragent account");
    expect(say(FREE_COACH_COPY.deleteCopy)).toBe(
      "Your free credits are erased, and this Google account gets no new ones for 24 months. Chats and Plan stay on this Mac.",
    );
    expect(say(FREE_COACH_COPY.receiptOtherDevice)).toBe(
      "Coach AI: Free Coach signed in on another device",
    );
    expect(say(FREE_COACH_COPY.receiptNotEnough)).toBe(
      "Coach AI: Free Coach, not enough free credits for a reply",
    );
    expect(say(freeCoachNoCreditsKept("Claude Code"))).toBe(
      "This Google account doesn’t have enough free credits for a reply, so Claude Code stays selected.",
    );
    expect(say(freeCoachCountCopy("creditsLeft", 1))).toBe("1 credit left");
    expect(say(freeCoachCountCopy("creditsLeft", 42))).toBe("42 credits left");
    expect(say(freeCoachCountCopy("creditsNotEnough", 2))).toBe(
      "2 credits left · not enough for a reply",
    );
    expect(say(freeCoachCountCopy("creditsNotUpdated", 42))).toBe("42 credits left · not updated");
    expect(say(freeCoachCountCopy("low", 8))).toBe("8 free credits left.");
    expect(say(freeCoachCountCopy("laneHint", 50))).toBe("50 free credits included");
    expect(say(FREE_COACH_COPY.notSaved)).toBe(
      "Google sign-in worked, but this Mac couldn’t save your Free Coach sign-in.",
    );
    expect(say(freeCoachCountCopy("laneHint", 1))).toBe("1 free credit included");
  });

  it("gives the Change menu's Free Coach hint a count, never the raw key", () => {
    expect(SETUP_LANE_MENU_HINTS["free-coach"]).toEqual({
      key: "freeCoach.laneHint",
      vars: { count: 50 },
    });
    expect(say(SETUP_LANE_MENU_HINTS["free-coach"])).toBe("50 free credits included");
  });
});

describe("today's AI and Privacy texts without a Google client ID", () => {
  const unset = (offered: boolean) =>
    say(aiRowMessageCopy(null, createOnboardingState(), false, null, undefined, offered).subtitle);
  const tooltip = (offered: boolean) => {
    const copy = aiRowTooltipCopy(offered);
    return [say(copy.label), say(copy.lead), say(copy.body)];
  };
  const never = (offered: boolean) => privacyNeverItems(offered).map(say).at(-1);

  it("keeps today's exact text when Free Coach is not offered", () => {
    expect(unset(false)).toBe("Required — Enduragent doesn't include one");
    expect(tooltip(false)).toEqual([
      "About the AI that powers your coach",
      "Enduragent has no AI of its own",
      "It runs on a ChatGPT subscription, a Claude Code sign-in, an OpenRouter sign-in, or an API key you supply. Whichever you pick stays on this Mac.",
    ]);
    expect(never(false)).toBe("Your name or email. There is no Enduragent account.");
    expect(privacyNeverItems(false)).toHaveLength(5);
  });

  it("uses the Free Coach text only when Free Coach is offered", () => {
    expect(unset(true)).toBe("Required — choose Free Coach or your own AI");
    expect(tooltip(true)).toEqual([
      "About the AI that powers your coach",
      "Free Coach or your own AI",
      "Sign in with Google for Free Coach, or use ChatGPT, Claude Code, OpenRouter or an API key.",
    ]);
    expect(never(true)).toBe("Your name, email or Google account");
    expect(privacyNeverItems(true)).toHaveLength(5);
  });
});

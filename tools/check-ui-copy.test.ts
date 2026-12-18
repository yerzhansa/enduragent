import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ALLOWLIST, findUiCopyProblems, type UiCopyProblem } from "./check-ui-copy.js";

function problems(values: Record<string, string>, allowlist = {}): UiCopyProblem[] {
  const catalog: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const names = key.split(".");
    let node = catalog;
    for (const name of names.slice(0, -1)) {
      node[name] ??= {};
      node = node[name] as Record<string, unknown>;
    }
    node[names.at(-1) ?? key] = value;
  }
  return findUiCopyProblems(catalog, allowlist);
}

function rules(values: Record<string, string>): string[] {
  return problems(values).map((problem) => `${problem.key}: ${problem.rule}`);
}

describe("check-ui-copy", () => {
  it("passes one short sentence", () => {
    expect(
      rules({ "plan.calendar.details.replaceBody": "Build a new Plan with the coach." }),
    ).toEqual([]);
  });

  it("passes two sentences and flags a third", () => {
    expect(rules({ "plan.a": "Nothing was sent. Sign in again." })).toEqual([]);
    expect(rules({ "plan.a": "Nothing was sent. Sign in again. Then retry." })).toEqual([
      "plan.a: sentences",
    ]);
  });

  it("does not end a sentence at an abbreviation, a placeholder, or markup", () => {
    expect(
      rules({
        "plan.a": "Pick a hard day, e.g. Tuesday, for {{name}}. Open <1>Settings</1> to change it.",
      }),
    ).toEqual([]);
  });

  it("ends a sentence after the word no and inside closing quotes", () => {
    expect(rules({ "plan.a": "If it asks, say no. Then wait. Then retry." })).toEqual([
      "plan.a: sentences",
    ]);
    expect(rules({ "plan.a": "Choose “Check again.” Then wait. Then retry." })).toEqual([
      "plan.a: sentences",
    ]);
  });

  it("ends a sentence before a lowercase brand name", () => {
    expect(
      rules({ "plan.a": "Change applied. intervals.icu has it. Later weeks get it too." }),
    ).toEqual(["plan.a: sentences"]);
  });

  it("does not end a sentence inside a quoted label or a bracket", () => {
    expect(
      rules({
        "plan.a":
          "Choose “Why are activities hidden?” to learn more. Choose “Connect…” and sign in.",
        "plan.b": "Use a trainer (e.g.) for this. Then go.",
      }),
    ).toEqual([]);
  });

  it("allows plan as a verb", () => {
    expect(rules({ "chat.a": "Let the coach plan workouts around your week." })).toEqual([]);
  });

  it("flags a string over 160 characters", () => {
    expect(rules({ "plan.a": `${"a".repeat(160)}.` })).toEqual(["plan.a: characters"]);
    expect(rules({ "plan.a": `${"a".repeat(159)}.` })).toEqual([]);
  });

  it("flags a sentence over 18 words and counts a placeholder as one word", () => {
    const eighteen = "one two three four five six seven eight nine ten eleven twelve thirteen";
    expect(rules({ "plan.a": `${eighteen} fourteen fifteen sixteen {{count}} rides.` })).toEqual(
      [],
    );
    expect(
      rules({ "plan.a": `${eighteen} fourteen fifteen sixteen seventeen {{count}} rides.` }),
    ).toEqual(["plan.a: words"]);
  });

  it.each([
    "One Change Set waits for you.",
    "Your workouts were reconciled.",
    "The change was applied locally.",
    "The daemon stopped.",
    "Workouts in the rolling two-week window go out.",
    "Choose a Supporting Event.",
    "No Plan Workout matches.",
    "Open Plan workout details.",
    "Delete this plan workout?",
  ])("flags engineering words in %j", (value) => {
    expect(rules({ "chat.a": value })).toEqual(["chat.a: jargon"]);
  });

  it("accepts the plain replacements", () => {
    expect(
      rules({
        "chat.a": "Approve the calendar changes.",
        "chat.b": "Choose another race.",
        "chat.c": "No planned workout matches.",
      }),
    ).toEqual([]);
  });

  it("checks each plural form", () => {
    expect(
      rules({
        "plan.a_one": "One ride.",
        "plan.a_other": "{{count}} rides. Two. Three.",
      }),
    ).toEqual(["plan.a_other: sentences"]);
  });

  it("skips namespaces the desktop does not render", () => {
    expect(
      rules({
        "telegram.welcome": "One. Two. Three.",
        "cli.setup.intro": "One. Two. Three.",
      }),
    ).toEqual([]);
  });

  it("exempts an allowlisted key but reports allowlist entries that are stale", () => {
    const allowlist = {
      "settings.privacy.legal": { category: "legal", reason: "Privacy disclosure" },
      "settings.privacy.short": { category: "legal", reason: "Privacy disclosure" },
      "settings.privacy.gone": { category: "legal", reason: "Privacy disclosure" },
    } as const;
    expect(
      problems(
        {
          "settings.privacy.legal": "One. Two. Three.",
          "settings.privacy.short": "One.",
        },
        allowlist,
      ).map((problem) => `${problem.key}: ${problem.rule}`),
    ).toEqual(["settings.privacy.short: allowlist", "settings.privacy.gone: allowlist"]);
  });

  it("checks Free Coach copy and lets only its Privacy line past the word limit", () => {
    expect(rules({ "freeCoach.hint": "One. Two. Three." })).toEqual(["freeCoach.hint: sentences"]);
    const english: unknown = JSON.parse(
      readFileSync(new URL("../packages/i18n/catalogs/en.json", import.meta.url), "utf8"),
    );
    const freeCoach = (english as { freeCoach: Record<string, string> }).freeCoach;
    const withoutAllowlist = findUiCopyProblems({ freeCoach }, {});
    expect(withoutAllowlist.map((problem) => `${problem.key}: ${problem.rule}`)).toEqual([
      "freeCoach.privacySent: words",
    ]);
    expect(ALLOWLIST["freeCoach.privacySent"]?.category).toBe("legal");
  });
});

import { describe, expect, it } from "vitest";
import type {
  PlanCreationCardModel,
  PlanCreationFtpFacts,
  PlanCreationWeek,
} from "@enduragent/coach-contract";
import { addCivilDays } from "@enduragent/engine/sport";
import type { PlanCreationSeedV1 } from "@enduragent/kernel/planning";
import { buildPlanCreationDraft } from "../src/plan-creation-draft.js";
import { firstDayOfWeekFrom } from "../src/plan-creation-composition.js";
import { deriveUsualWeek, usualWeekWindow, type UsualWeekRide } from "../src/usual-week.js";
import { planCreationHost } from "./helpers/plan-creation-host.js";
import {
  loadV1Fixture,
  V1_FIXTURE_TODAY,
  type V1FixtureName,
} from "./helpers/plan-creation-v1-fixtures.js";
import {
  activatePlanCreationCard,
  FIXED_WEEK,
  setPlanCreationInputs,
  startPlanCreation,
} from "./helpers/plan-creation-v2.js";

const CANDIDATE = "00000000000000000000000301";
const ESTIMATE = { kind: "no-ftp", estimateWatts: 276 } as const;

async function v1Host(name: V1FixtureName) {
  return planCreationHost({
    today: V1_FIXTURE_TODAY,
    facts: ESTIMATE,
    seed: (store) => loadV1Fixture(store, name),
  });
}

async function v1Rows(host: Awaited<ReturnType<typeof v1Host>>) {
  return host.store.all(
    "SELECT id, answer_key, value_json, creation_version FROM plan_creation_answer ORDER BY creation_version",
  );
}

describe("an unfinished v1 Plan creation", () => {
  it.each<[V1FixtureName, Partial<PlanCreationCardModel>]>([
    [
      "in-progress-fitness",
      {
        status: "in-progress",
        step: "draft",
        goal: { kind: "focus", focus: "general", weeks: 12 },
        week: expect.objectContaining({
          value: {
            mode: "fixed",
            usableWeekdays: [2, 4, 6, 7],
            weeklyHoursLimit: 8,
            longestWorkoutHours: 3,
            baseline: "regular",
            source: { kind: "athlete" },
          },
        }),
        limits: { rules: [{ kind: "weekday-unavailable", day: 4 }] },
        overrides: {},
      },
    ],
    [
      "in-progress-pending-check",
      {
        status: "in-progress",
        step: "week",
        goal: { kind: "focus", focus: "general", weeks: 8 },
        limits: null,
        draft: null,
      },
    ],
    [
      "in-review-event",
      {
        status: "review",
        step: "draft",
        goal: { kind: "event-candidate", candidateId: CANDIDATE },
        week: expect.objectContaining({
          value: {
            mode: "flexible",
            weeklyHoursLimit: 6,
            longestWorkoutHours: 2,
            baseline: "occasional",
            source: { kind: "athlete" },
          },
        }),
        limits: {
          rules: [
            { kind: "weekday-duration", day: 3, minutes: 45 },
            { kind: "max-duration", minutes: 90, end: "1998-01-25" },
          ],
        },
        overrides: { ftp: { kind: "eftp", watts: 276 } },
      },
    ],
  ])("reads %s as the three inputs and leaves its v1 rows as they are", async (name, expected) => {
    const host = await v1Host(name);
    const before = await v1Rows(host);
    const card = await host.operations.readCard();
    expect(card).toMatchObject(expected);
    expect(await v1Rows(host)).toEqual(before);
  });

  it("builds a v2 Draft for a v1 creation in review and activates it as the next revision", async () => {
    const host = await v1Host("in-review-event");
    const card = await host.operations.readCard();
    if (card?.draft === null || card === null) throw new Error("Expected a v2 Draft");
    expect(card.draft).toMatchObject({
      goal: { kind: "event", name: "Valley Gran Fondo", date: "1998-04-25" },
      ftp: 276,
      input: { version: 2 },
    });
    const activated = await activatePlanCreationCard(host.operations, card, host.nextId);
    expect(
      await host.store.all(
        "SELECT revision_number, parent_revision_number FROM plan_creation_draft_revision ORDER BY revision_number",
      ),
    ).toEqual([
      { revision_number: 1, parent_revision_number: null },
      { revision_number: 2, parent_revision_number: 1 },
    ]);
    expect(
      await host.store.get("SELECT name, status FROM plan WHERE id=?", [activated.planId]),
    ).toEqual({ name: "Valley Gran Fondo", status: "active" });
  });

  it("lets a v2 set replace one converted input and keeps the rest", async () => {
    const host = await v1Host("in-progress-pending-check");
    const card = await host.operations.readCard();
    if (card === null) throw new Error("Expected a card");
    const before = await v1Rows(host);
    const next = await setPlanCreationInputs(
      host.operations,
      card,
      { week: FIXED_WEEK },
      host.nextId,
    );
    expect(next).toMatchObject({
      step: "limits",
      goal: card.goal,
      week: { value: FIXED_WEEK },
      limits: null,
    });
    const after = await v1Rows(host);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length).map((row) => row.answer_key)).toEqual(["week"]);
  });
});

describe("the Usual Week on the card", () => {
  const today = "1998-09-02";
  const window = usualWeekWindow(today, 1);
  const rides: UsualWeekRide[] = Array.from({ length: 6 }, (_, week) =>
    [2, 4, 6].map((day) => ({
      localDate: addCivilDays(window.start, week * 7 + day - 1),
      movingSeconds: day === 6 ? 7_200 : 3_600,
      elapsedSeconds: null,
    })),
  ).flat();
  const saved: Omit<PlanCreationWeek, "source"> = {
    mode: "flexible",
    weeklyHoursLimit: 5,
    longestWorkoutHours: 2,
    baseline: "occasional",
  };

  it("shows the saved preference ahead of history and builds nothing until the athlete sets a week", async () => {
    const host = await planCreationHost({
      usualWeek: (firstDay, day) =>
        deriveUsualWeek({
          rides,
          covered: true,
          preference: { id: "0".repeat(25) + "9", value: saved },
          today: day,
          firstDay,
        }),
    });
    const started = await startPlanCreation(host.operations, host.nextId());
    const card = await setPlanCreationInputs(
      host.operations,
      started,
      { goal: { kind: "focus", focus: "endurance", weeks: 6 } },
      host.nextId,
    );
    expect(card).toMatchObject({
      step: "week",
      draft: null,
      week: {
        value: null,
        prefill: { ...saved, source: { kind: "preference", preferenceId: `${"0".repeat(25)}9` } },
        window,
        evidence: { riddenWeeks: 6, rideDayMinWeeks: 3 },
      },
    });
    expect(card.week.history?.weeks).toHaveLength(6);
    const accepted = await setPlanCreationInputs(
      host.operations,
      card,
      {
        week: {
          ...FIXED_WEEK,
          source: { kind: "history", windowStart: window.start, windowEnd: window.end },
        },
      },
      host.nextId,
    );
    expect(accepted.week.value?.source).toEqual({
      kind: "history",
      windowStart: window.start,
      windowEnd: window.end,
    });
    expect(accepted.week.prefill?.source.kind).toBe("preference");
    const done = await setPlanCreationInputs(
      host.operations,
      accepted,
      { limits: { rules: [] } },
      host.nextId,
    );
    expect(done.draft?.input.week).toEqual(accepted.week.value);
  });

  it("prefills from covered history without a preference, and leaves presets to the athlete without either", async () => {
    const fromHistory = await planCreationHost({
      usualWeek: (firstDay, day) =>
        deriveUsualWeek({ rides, covered: true, preference: null, today: day, firstDay }),
    });
    const history = await startPlanCreation(fromHistory.operations, fromHistory.nextId());
    expect(history.week.prefill?.source).toEqual({
      kind: "history",
      windowStart: window.start,
      windowEnd: window.end,
    });
    const uncovered = await planCreationHost({
      usualWeek: (firstDay, day) =>
        deriveUsualWeek({ rides, covered: false, preference: null, today: day, firstDay }),
    });
    const presets = await startPlanCreation(uncovered.operations, uncovered.nextId());
    expect(presets.week).toMatchObject({
      value: null,
      prefill: null,
      history: null,
      evidence: null,
    });
  });

  it("falls back to no history when the Usual Week cannot be read", async () => {
    const host = await planCreationHost({
      usualWeek: () => {
        throw new Error("disk I/O error");
      },
    });
    const card = await startPlanCreation(host.operations, host.nextId());
    expect(card.week).toEqual({
      value: null,
      prefill: null,
      history: null,
      evidence: null,
      window: usualWeekWindow(today, 1),
    });
  });
});

describe("the first day of the week", () => {
  it.each([
    [{ ENDURAGENT_FIRST_DAY_OF_WEEK: "7" }, 7],
    [{ ENDURAGENT_FIRST_DAY_OF_WEEK: "6" }, 6],
    [{ ENDURAGENT_FIRST_DAY_OF_WEEK: "0" }, 1],
    [{ ENDURAGENT_FIRST_DAY_OF_WEEK: "8" }, 1],
    [{ ENDURAGENT_FIRST_DAY_OF_WEEK: "2.5" }, 1],
    [{}, 1],
  ])("reads %o from the daemon env as %i", (env, day) => {
    expect(firstDayOfWeekFrom(env)).toBe(day);
  });
});

describe("the Draft fingerprint", () => {
  const seed = (date: string, priority?: "A" | "B"): PlanCreationSeedV1 => ({
    schemaVersion: 1,
    eventCandidates: [
      {
        candidateId: CANDIDATE,
        name: "Autumn Fondo",
        date,
        ...(priority === undefined ? {} : { priority }),
      },
    ],
  });
  const inputs = {
    goal: { kind: "event-candidate", candidateId: CANDIDATE } as const,
    week: FIXED_WEEK,
    limits: { rules: [] },
    overrides: {},
  };
  const context = (ftp: PlanCreationFtpFacts, firstDay = 1) => ({
    today: "1998-09-02",
    firstDay,
    ftp,
    history: null,
  });
  const fingerprint = (
    from: PlanCreationSeedV1,
    ftp: PlanCreationFtpFacts = { kind: "estimate", watts: 250 },
    firstDay = 1,
  ) => {
    const build = buildPlanCreationDraft(inputs, from, context(ftp, firstDay));
    if (build?.kind !== "draft") throw new Error("Expected a Draft");
    return build.draft.inputFingerprint;
  };

  it("stays the same for the same inputs and facts", () => {
    expect(fingerprint(seed("1998-11-29"))).toBe(fingerprint(seed("1998-11-29")));
  });

  it("changes when the synced race moves or changes priority", () => {
    const base = fingerprint(seed("1998-11-29", "A"));
    expect(fingerprint(seed("1998-12-06", "A"))).not.toBe(base);
    expect(fingerprint(seed("1998-11-29", "B"))).not.toBe(base);
  });

  it("changes when the FTP changes, whether from the estimate or intervals.icu", () => {
    const base = fingerprint(seed("1998-11-29"));
    expect(fingerprint(seed("1998-11-29"), { kind: "estimate", watts: 260 })).not.toBe(base);
    const intervals = fingerprint(seed("1998-11-29"), { kind: "intervals", watts: 250 });
    expect(intervals).not.toBe(base);
    expect(fingerprint(seed("1998-11-29"), { kind: "intervals", watts: 260 })).not.toBe(intervals);
  });

  it("changes with the first day of the week", () => {
    expect(fingerprint(seed("1998-11-29"), undefined, 7)).not.toBe(fingerprint(seed("1998-11-29")));
  });
});

import { describe, expect, it, vi } from "vitest";
import type {
  PlanCreationCardModel,
  PlanCreationInputGoal,
  PlanCreationLimits,
  PlanCreationWeek,
} from "@enduragent/coach-contract";
import { hardSessionsPerWeek } from "../src/plan-creation-draft.js";
import { startChoiceOf } from "../src/plan-start-ftp.js";
import { planCreationHost } from "./helpers/plan-creation-host.js";
import {
  activatePlanCreation,
  activatePlanCreationCard,
  FIXED_WEEK,
  setPlanCreationInputs,
  startPlanCreation,
} from "./helpers/plan-creation-v2.js";

const GOAL: PlanCreationInputGoal = { kind: "focus", focus: "general", weeks: 8 };
const NONE: PlanCreationLimits = { rules: [] };

type Host = Awaited<ReturnType<typeof planCreationHost>>;

async function filled(host: Host, week: PlanCreationWeek = FIXED_WEEK) {
  const card = await startPlanCreation(host.operations, host.nextId());
  return setPlanCreationInputs(
    host.operations,
    card,
    { goal: GOAL, week, limits: NONE },
    host.nextId,
  );
}

async function set(
  host: Host,
  card: PlanCreationCardModel,
  input: Parameters<typeof setPlanCreationInputs>[2],
) {
  return setPlanCreationInputs(host.operations, card, input, host.nextId);
}

describe("Plan creation inputs", () => {
  it("stores each input as a v2 row and derives the step from what is set", async () => {
    const host = await planCreationHost();
    const started = await startPlanCreation(host.operations, host.nextId());
    expect(started).toMatchObject({ step: "goal", goal: null, limits: null, draft: null });
    const withGoal = await set(host, started, { goal: GOAL });
    expect(withGoal).toMatchObject({ step: "week", goal: GOAL, draft: null });
    const withWeek = await set(host, withGoal, { week: FIXED_WEEK });
    expect(withWeek).toMatchObject({ step: "limits", week: { value: FIXED_WEEK }, draft: null });
    const withLimits = await set(host, withWeek, { limits: NONE });
    expect(withLimits).toMatchObject({ step: "draft", limits: NONE, draftProblem: null });
    expect(withLimits.draft?.weeks).toHaveLength(8);
    const withOverrides = await set(host, withLimits, { overrides: { maxHardSessionsPerWeek: 1 } });
    expect(withOverrides).toMatchObject({
      step: "draft",
      overrides: { maxHardSessionsPerWeek: 1 },
    });
    const stored = await host.store.all(
      "SELECT answer_key, value_json FROM plan_creation_answer ORDER BY creation_version",
    );
    expect(stored.map((row) => [row.answer_key, JSON.parse(String(row.value_json))])).toEqual([
      ["goal", { version: 2, value: GOAL }],
      ["week", { version: 2, value: FIXED_WEEK }],
      ["limits", { version: 2, value: NONE }],
      ["overrides", { version: 2, value: { maxHardSessionsPerWeek: 1 } }],
    ]);
  });

  it("builds a Draft once the athlete says there is nothing to plan around", async () => {
    const host = await planCreationHost();
    const card = await filled(host);
    expect(card.limits).toEqual({ rules: [] });
    expect(card.draft?.input.limits).toEqual({ rules: [] });
    expect(card.quickChanges.length).toBeGreaterThan(0);
  });

  it("keeps the other inputs when the goal or the week changes, and rebuilds the Draft", async () => {
    const host = await planCreationHost();
    const card = await filled(host);
    const rule = { kind: "weekday-unavailable", day: 3 } as const;
    const limited = await set(host, card, { limits: { rules: [rule] } });
    const goal: PlanCreationInputGoal = { kind: "focus", focus: "raise-ftp", weeks: 12 };
    const regoaled = await set(host, limited, { goal });
    expect(regoaled).toMatchObject({
      goal,
      week: { value: FIXED_WEEK },
      limits: { rules: [rule] },
    });
    expect(regoaled.draft?.weeks).toHaveLength(12);
    expect(regoaled.draft?.outputFingerprint).not.toBe(limited.draft?.outputFingerprint);
    const week: PlanCreationWeek = { ...FIXED_WEEK, weeklyHoursLimit: 5, longestWorkoutHours: 2 };
    const reweeked = await set(host, regoaled, { week });
    expect(reweeked).toMatchObject({ goal, week: { value: week }, limits: { rules: [rule] } });
    expect(reweeked.draft?.inputFingerprint).not.toBe(regoaled.draft?.inputFingerprint);
    expect(
      reweeked.draft?.weeks.flatMap((entry) => entry.workouts.map((workout) => workout.date)),
    ).not.toContainEqual(expect.stringMatching(/^1998-09-(09|16|23|30)$/u));
  });

  it("rejects a goal it cannot resolve and an event or start in the past", async () => {
    const host = await planCreationHost();
    const card = await filled(host);
    const before = await host.rows();
    const attempts = [
      { key: "goal", value: { kind: "event-candidate", candidateId: "0".repeat(26) } },
      { key: "goal", value: { kind: "event-manual", name: "Old race", date: "1998-09-01" } },
      { key: "overrides", value: { start: "1998-09-01" } },
    ] as const;
    for (const attempt of attempts) {
      expect(
        await host.operations["plan_creation.set"]({
          commandId: host.nextId(),
          creationId: card.creationId,
          expectedVersion: card.version,
          ...attempt,
        }),
      ).toEqual({ status: "rejected", reason: "invalid-input", planCreation: card });
    }
    expect(await host.rows()).toEqual(before);
  });

  it("offers each quick change only when it changes the Draft, and applies it through set", async () => {
    const host = await planCreationHost();
    const card = await filled(host);
    expect(card.quickChanges).toEqual([
      "one-less-hard-day",
      "longer-weekend-ride",
      "start-a-week-later",
    ]);
    const quick = async (
      from: PlanCreationCardModel,
      change: (typeof card.quickChanges)[number],
    ) => {
      const result = await host.operations["plan_creation.quick_change"]({
        commandId: host.nextId(),
        creationId: from.creationId,
        expectedVersion: from.version,
        change,
      });
      if (result.status !== "set") throw new Error(`Rejected ${change}: ${result.reason}`);
      return result.planCreation;
    };
    if (card.draft === null) throw new Error("Expected a Draft");
    const hard = hardSessionsPerWeek(card.draft);
    const fewer = await quick(card, "one-less-hard-day");
    expect(fewer.overrides.maxHardSessionsPerWeek).toBe(hard - 1);
    if (fewer.draft === null) throw new Error("Expected a Draft");
    expect(hardSessionsPerWeek(fewer.draft)).toBe(hard - 1);
    const longer = await quick(fewer, "longer-weekend-ride");
    expect(longer.week.value).toEqual({
      ...FIXED_WEEK,
      longestWorkoutHours: FIXED_WEEK.longestWorkoutHours + 0.5,
      source: { kind: "athlete" },
    });
    expect(longer.overrides.maxHardSessionsPerWeek).toBe(hard - 1);
    const later = await quick(longer, "start-a-week-later");
    expect(later.overrides.start).toBe("1998-09-14");
    expect(later.draft?.start).toBe("1998-09-14");
  });

  it("refuses a quick change that is not on offer", async () => {
    const host = await planCreationHost();
    const tight: PlanCreationWeek = { ...FIXED_WEEK, weeklyHoursLimit: 3, longestWorkoutHours: 3 };
    const card = await filled(host, tight);
    expect(card.quickChanges).not.toContain("longer-weekend-ride");
    const goalOnly = await startPlanCreation(
      (await planCreationHost()).operations,
      "other-host-start",
    );
    expect(goalOnly.quickChanges).toEqual([]);
    expect(
      await host.operations["plan_creation.quick_change"]({
        commandId: host.nextId(),
        creationId: card.creationId,
        expectedVersion: card.version,
        change: "longer-weekend-ride",
      }),
    ).toEqual({ status: "rejected", reason: "invalid-input", planCreation: card });
  });

  it("defaults the start to the next first day of the week of the region", async () => {
    const monday = await planCreationHost({ firstDay: 1 });
    const sunday = await planCreationHost({ firstDay: 7 });
    const saturday = await planCreationHost({ firstDay: 6 });
    expect((await filled(monday)).startDefault).toBe("1998-09-07");
    expect((await filled(sunday)).startDefault).toBe("1998-09-06");
    const card = await filled(saturday);
    expect(card.startDefault).toBe("1998-09-05");
    expect(card.draft?.start).toBe("1998-09-05");
  });
});

describe("Plan creation preview", () => {
  it("builds with unsaved limits and stores nothing", async () => {
    const host = await planCreationHost();
    const card = await filled(host);
    const before = await host.rows();
    const unsaved = { rules: [{ kind: "weekday-unavailable", day: 1 } as const] };
    const preview = await host.operations["plan_creation.preview"]({
      creationId: card.creationId,
      expectedVersion: card.version,
      limits: unsaved,
    });
    if (preview.status !== "previewed") throw new Error(`Expected a preview: ${preview.status}`);
    expect(preview.draft.input.limits).toEqual(unsaved);
    expect(preview.draft.outputFingerprint).not.toBe(card.draft?.outputFingerprint);
    expect(await host.rows()).toEqual(before);
    expect(await host.operations.readCard()).toEqual(card);
    const stored = await host.operations["plan_creation.preview"]({
      creationId: card.creationId,
      expectedVersion: card.version,
    });
    expect(stored).toEqual({ status: "previewed", draft: card.draft });
  });

  it("previews with no saved limits as nothing to plan around, and refuses without a goal and week", async () => {
    const host = await planCreationHost();
    const started = await startPlanCreation(host.operations, host.nextId());
    expect(
      await host.operations["plan_creation.preview"]({
        creationId: started.creationId,
        expectedVersion: started.version,
      }),
    ).toEqual({ status: "rejected", reason: "not-ready", planCreation: started });
    const weekSet = await set(host, started, { goal: GOAL, week: FIXED_WEEK });
    const preview = await host.operations["plan_creation.preview"]({
      creationId: weekSet.creationId,
      expectedVersion: weekSet.version,
    });
    expect(preview).toMatchObject({ status: "previewed", draft: { input: { limits: NONE } } });
    expect(
      await host.operations["plan_creation.preview"]({
        creationId: weekSet.creationId,
        expectedVersion: weekSet.version - 1,
      }),
    ).toMatchObject({ status: "rejected", reason: "stale-version" });
  });
});

describe("Plan creation read_limits", () => {
  const reading = (value: unknown) => {
    const translateIntent = vi.fn(async (_text: string, schema: { parse(v: unknown): unknown }) =>
      value === null ? null : schema.parse(value),
    );
    return { translateIntent: translateIntent as never, calls: translateIntent };
  };

  it("returns the rules it read and stores nothing", async () => {
    const translator = reading({
      rules: [{ kind: "weekday-unavailable", day: 4 }],
      unmatched: [],
    });
    const host = await planCreationHost({ translator });
    await filled(host);
    const before = await host.rows();
    expect(
      await host.operations["plan_creation.read_limits"]({ text: "No rides on Thursdays" }),
    ).toEqual({ status: "read", rules: [{ kind: "weekday-unavailable", day: 4 }], unmatched: [] });
    expect(translator.calls).toHaveBeenCalledWith(
      "No rides on Thursdays",
      expect.anything(),
      expect.objectContaining({ field: "limits", today: "1998-09-02" }),
    );
    expect(await host.rows()).toEqual(before);
  });

  it("returns the fragments it could not read, trimmed and capped", async () => {
    const long = `  ${"gravel ".repeat(40)}  `;
    const translator = reading({
      rules: [{ kind: "hard-weekday", day: 6 }],
      unmatched: [" swim on Tuesdays ", long, "   ", "a", "b", "c", "d", "e"],
    });
    const host = await planCreationHost({ translator });
    const result = await host.operations["plan_creation.read_limits"]({
      text: "Hard on Saturdays, swim on Tuesdays",
    });
    if (result.status !== "read") throw new Error("Expected a reading");
    expect(result.rules).toEqual([{ kind: "hard-weekday", day: 6 }]);
    expect(result.unmatched).toEqual([
      "swim on Tuesdays",
      long.trim().slice(0, 200).trim(),
      "a",
      "b",
      "c",
    ]);
  });

  it("says it failed when the model cannot read the text, and refuses empty text", async () => {
    const host = await planCreationHost({ translator: reading(null) });
    expect(await host.operations["plan_creation.read_limits"]({ text: "???" })).toEqual({
      status: "failed",
    });
    await expect(host.operations["plan_creation.read_limits"]({ text: "   " })).rejects.toThrow();
  });
});

describe("Plan creation activate", () => {
  it("activates the Draft the athlete saw and names the Plan after the goal", async () => {
    const host = await planCreationHost({ facts: { kind: "no-ftp", estimateWatts: 250 } });
    const card = await filled(host);
    const activated = await activatePlanCreationCard(host.operations, card, host.nextId);
    const plan = await host.store.get("SELECT name, status FROM plan WHERE id=?", [
      activated.planId,
    ]);
    expect(plan).toEqual({ name: "General fitness", status: "active" });
    const snapshot = await host.store.get(
      "SELECT snapshot_json FROM plan_revision WHERE plan_id=?",
      [activated.planId],
    );
    expect(startChoiceOf(JSON.parse(String(snapshot?.snapshot_json)))).toEqual({
      watts: 250,
      basis: "plan-estimate",
    });
    expect(await host.operations.readCard()).toBeNull();
    expect((await host.rows()).revisions).toBe(1);
  });

  it("returns draft-changed with the new Draft when a sync moved the FTP, and stores nothing", async () => {
    const host = await planCreationHost({ facts: { kind: "no-ftp", estimateWatts: 250 } });
    const card = await filled(host);
    expect(card.draft?.input.overrides.ftp).toEqual({ kind: "eftp", watts: 250 });
    host.state.facts = { kind: "has-ftp", watts: 280 };
    const before = await host.rows();
    const result = await host.operations["plan_creation.activate"]({
      commandId: host.nextId(),
      creationId: card.creationId,
      expectedVersion: card.version,
      incumbent: null,
      outputFingerprint: card.draft?.outputFingerprint ?? "",
    });
    if (result.status !== "draft-changed")
      throw new Error(`Expected draft-changed: ${result.status}`);
    expect(result.planCreation.draft).toMatchObject({
      ftp: 280,
      input: { overrides: { ftp: { kind: "intervals-ftp" } } },
    });
    expect(result.planCreation.draft?.inputFingerprint).not.toBe(card.draft?.inputFingerprint);
    expect(await host.rows()).toEqual(before);
    const activated = await activatePlanCreationCard(
      host.operations,
      result.planCreation,
      host.nextId,
    );
    const snapshot = await host.store.get(
      "SELECT snapshot_json FROM plan_revision WHERE plan_id=?",
      [activated.planId],
    );
    expect(JSON.parse(String(snapshot?.snapshot_json))).toMatchObject({ ftp: 280 });
    expect(startChoiceOf(JSON.parse(String(snapshot?.snapshot_json)))).toBeNull();
  });

  it("refuses before the limits are set and when no workout fits", async () => {
    const host = await planCreationHost();
    const started = await startPlanCreation(host.operations, host.nextId());
    const partial = await set(host, started, { goal: GOAL, week: FIXED_WEEK });
    const activate = (card: PlanCreationCardModel) =>
      host.operations["plan_creation.activate"]({
        commandId: host.nextId(),
        creationId: card.creationId,
        expectedVersion: card.version,
        incumbent: null,
        outputFingerprint: "0".repeat(64),
      });
    expect(await activate(partial)).toEqual({
      status: "rejected",
      reason: "not-ready",
      planCreation: partial,
    });
    const blocked = await set(host, partial, {
      limits: {
        rules:
          FIXED_WEEK.mode === "fixed"
            ? FIXED_WEEK.usableWeekdays.map(
                (day) => ({ kind: "weekday-unavailable", day }) as const,
              )
            : [],
      },
    });
    expect(blocked).toMatchObject({ step: "draft", draft: null, quickChanges: [] });
    expect(blocked.draftProblem?.reason).toBe("no-workouts");
    expect(await activate(blocked)).toEqual({
      status: "rejected",
      reason: "no-workouts",
      planCreation: blocked,
    });
    expect((await host.rows()).plans).toBe(0);
  });

  it("closes the incumbent Plan when the athlete replaces it", async () => {
    const host = await planCreationHost();
    const first = await activatePlanCreation(
      host.operations,
      { goal: GOAL, week: FIXED_WEEK },
      host.nextId,
    );
    const second = await activatePlanCreation(
      host.operations,
      {
        goal: { kind: "event-manual", name: "Autumn Fondo", date: "1998-11-29" },
        week: FIXED_WEEK,
      },
      host.nextId,
    );
    expect(second.closedPlanId).toBe(first.planId);
    expect(
      await host.store.all("SELECT id, name, status FROM plan ORDER BY created_at_ms, id"),
    ).toEqual([
      { id: first.planId, name: "General fitness", status: "ended" },
      { id: second.planId, name: "Autumn Fondo", status: "active" },
    ]);
  });
});

describe("Plan creation FTP override", () => {
  it("builds past an override the FTP facts have outgrown and still takes other changes", async () => {
    const host = await planCreationHost({ facts: { kind: "no-ftp", estimateWatts: 276 } });
    const card = await set(host, await filled(host), {
      overrides: { ftp: { kind: "eftp", watts: 276 } },
    });
    expect(card.draft?.input.overrides.ftp).toEqual({ kind: "eftp", watts: 276 });
    host.state.facts = { kind: "no-ftp", estimateWatts: 280 };
    const outgrown = await host.operations.readCard();
    expect(outgrown?.overrides.ftp).toEqual({ kind: "eftp", watts: 276 });
    expect(outgrown?.draft?.input.overrides.ftp).toEqual({ kind: "eftp", watts: 280 });
    if (outgrown === null) throw new Error("Expected a card");
    const later = await host.operations["plan_creation.quick_change"]({
      commandId: host.nextId(),
      creationId: outgrown.creationId,
      expectedVersion: outgrown.version,
      change: "start-a-week-later",
    });
    expect(later).toMatchObject({
      status: "set",
      planCreation: { overrides: { start: "1998-09-14" } },
    });
    if (later.status !== "set") throw new Error("Expected the quick change");
    expect(
      await host.operations["plan_creation.set"]({
        commandId: host.nextId(),
        creationId: later.planCreation.creationId,
        expectedVersion: later.planCreation.version,
        key: "overrides",
        value: { ftp: { kind: "eftp", watts: 270 } },
      }),
    ).toMatchObject({ status: "rejected", reason: "invalid-input" });
  });
});

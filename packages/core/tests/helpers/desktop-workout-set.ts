import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UsageEvent } from "@enduragent/coach-contract";
import type { Preparation, PreparedChange } from "@enduragent/engine";
import {
  openDesktopWorkoutSet,
  type DesktopWorkoutSet,
  type LookAgain,
  type PressResult,
  type WorkoutPress,
} from "../../src/workout-change-sets/desktop.js";
import { filledCalendar, type FilledCalendar } from "./filled-calendar.js";

export const TODAY = "1998-03-03";

export const ride = (change: Partial<Extract<PreparedChange, { kind: "add" }>> = {}) =>
  ({
    kind: "add",
    sport: "cycling",
    date: "1998-03-05",
    name: "Steady 50",
    durationSeconds: 3_000,
    description: "- 50m 120w",
    effort: "120 W",
    structure: null,
    trainingLoad: null,
    ...change,
  }) as const satisfies PreparedChange;

export async function desktopWorkoutSet(calendar: FilledCalendar = filledCalendar()) {
  const dataDir = await mkdtemp(join(tmpdir(), "desktop-workout-set-"));
  const now = { ms: Date.parse(`${TODAY}T10:00:00.000Z`) };
  const events: UsageEvent[] = [];
  const open = () =>
    openDesktopWorkoutSet({
      dataDir,
      client: calendar.client,
      timezone: () => "UTC",
      now: () => now.ms,
      changed: () => undefined,
      record: (event) => events.push(event),
    });
  let set: DesktopWorkoutSet = await open();
  let turn = 0;
  let planned: LookAgain | undefined;

  const prepare = (preparation: Preparation, turnId: string, attemptId = "attempt-1") =>
    set.preparation.prepare({ chatId: "desktop", turnId, attemptId, preparation });
  const settle = (turnId: string, outcome: "commit" | "abandon", attemptId = "attempt-1") =>
    set.preparation.settleTurn({ chatId: "desktop", turnId, attemptId, outcome });
  const view = () => {
    const read = set.read();
    if (read === null) throw new Error("No workout card is open.");
    return read;
  };
  const carryOut = async (result: PressResult) => {
    if (result.status === "refused") return result.reason;
    planned = (await result.run()) ?? planned;
    return set.read()?.state ?? "decided";
  };
  return {
    calendar,
    dataDir,
    events,
    now,
    prepare,
    settle,
    view,
    set: () => set,
    async commit(changes: readonly PreparedChange[], turnId = `turn-${++turn}`) {
      const result = await prepare({ kind: "complete", changes }, turnId);
      if (result.kind !== "prepared") throw new Error(result.message);
      await settle(turnId, "commit");
      return view();
    },
    async press(press: WorkoutPress, seen = view()) {
      return carryOut(await set.press({ setId: seen.setId, revision: seen.revision, press }));
    },
    planned: () => planned,
    async plannedLook() {
      if (planned === undefined) throw new Error("No look is planned.");
      const { inMs, start } = planned;
      planned = undefined;
      now.ms += inMs;
      return carryOut(await start());
    },
    async restart() {
      set = await open();
    },
    remove: () => rm(dataDir, { recursive: true, force: true }),
  };
}

export type DesktopWorkoutSetHarness = Awaited<ReturnType<typeof desktopWorkoutSet>>;

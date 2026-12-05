import { morningCheckCardId, type CoachCardWorkout } from "@enduragent/coach-contract";
import {
  COACH_TEXT_DEADLINE_MS,
  type MorningCheckWriterFacts,
  type MorningCheckWriterPort,
} from "@enduragent/engine/coach-text-writer";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import type { CoachCards } from "../coach-timeline/cards.js";
import { isoOf } from "../plan-calendar-read.js";
import {
  morningFacts,
  readRecentLoad,
  readTodayWorkout,
  readWellnessMornings,
  wellnessArrived,
} from "./morning-facts.js";

const WELLNESS_FROM_MINUTES = 5 * 60;
const WITHOUT_WELLNESS_MINUTES = 9 * 60;
const SKIPPED_FROM_MINUTES = 12 * 60;

export type MorningCheckMoment = "too-early" | "wait" | "post" | "too-late";

export function morningCheckMoment(localMinutes: number, arrived: boolean): MorningCheckMoment {
  if (localMinutes < WELLNESS_FROM_MINUTES) return "too-early";
  if (localMinutes >= SKIPPED_FROM_MINUTES) return "too-late";
  return arrived || localMinutes >= WITHOUT_WELLNESS_MINUTES ? "post" : "wait";
}

export function localMinutesOf(ms: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const part = (type: "hour" | "minute") =>
    Number(parts.find((entry) => entry.type === type)?.value ?? "0");
  return part("hour") * 60 + part("minute");
}

export interface MorningCheckDeps {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly cards: CoachCards;
  readonly coachText: MorningCheckWriterPort & { available(): boolean };
  readonly todayDateKey: () => number;
  readonly dateKeyOfMs: (ms: number) => number;
  readonly now: () => number;
  readonly timezone: () => string;
  readonly writerDeadlineMs?: number;
  readonly logger?: { warn(event: string): void };
}

export interface MorningChecks {
  consider(): Promise<void>;
}

export function createMorningChecks(deps: MorningCheckDeps): MorningChecks {
  let running: Promise<void> = Promise.resolve();

  const write = async (facts: MorningCheckWriterFacts): Promise<string | null> => {
    if (!deps.coachText.available()) return null;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, deps.writerDeadlineMs ?? COACH_TEXT_DEADLINE_MS);
    });
    try {
      return await Promise.race([
        deps.coachText.writeMorningCheck(facts, controller.signal),
        expired,
      ]);
    } catch {
      deps.logger?.warn("morning_check_note_not_written");
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const post = async (today: number, workout: CoachCardWorkout): Promise<void> => {
    const mornings = await readWellnessMornings(deps.store, today);
    const moment = morningCheckMoment(
      localMinutesOf(deps.now(), deps.timezone()),
      wellnessArrived(mornings, today),
    );
    if (moment !== "post") return;
    const facts = morningFacts(mornings, today);
    const body = await write({
      today: isoOf(today),
      workout: { name: workout.name, durationS: workout.durationS },
      facts: facts.writer,
      recentLoad: await readRecentLoad(deps.store, today),
    });
    await deps.cards.post(morningCheckCardId(isoOf(today)), {
      cardType: "morning-check",
      localDay: isoOf(today),
      workout,
      facts: facts.card,
      body,
      actions: ["ride-as-planned", "make-it-easier"],
    });
  };

  const consider = async (): Promise<void> => {
    const today = deps.todayDateKey();
    const moment = morningCheckMoment(localMinutesOf(deps.now(), deps.timezone()), false);
    if (moment === "too-early" || moment === "too-late") return;
    if (await deps.cards.has(morningCheckCardId(isoOf(today)))) return;
    const workout = await readTodayWorkout(deps.store, today, deps.dateKeyOfMs);
    if (workout !== null) await post(today, workout);
  };

  return {
    consider() {
      running = running.then(consider).catch(() => deps.logger?.warn("morning_check_not_posted"));
      return running;
    },
  };
}

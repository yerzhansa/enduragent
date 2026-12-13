import type {
  CoachCardDayWorkout,
  KnownCoachCard,
  KnownCoachCardResolution,
  SyncProblemCard,
  WorkoutCard,
  WeekReviewCard,
} from "@enduragent/coach-contract";
import type { SessionLine } from "./model-lines.js";

export function durationText(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes} min` : `${hours} h ${minutes % 60} min`;
}

function cardTime(ms: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("hour")}:${part("minute")}`;
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function present(parts: readonly (string | null)[]): string {
  return parts.filter((part): part is string => part !== null).join(", ");
}

function workoutText(name: string, durationS: number | null): string {
  return durationS === null ? name : `${name} (${durationText(durationS)})`;
}

function dayText(localDay: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(`${localDay}T00:00:00Z`));
}

function dayWorkoutText(workout: CoachCardDayWorkout): string {
  return `${dayText(workout.localDay)} ${workoutText(workout.name, workout.durationS)}`;
}

function countText(count: { readonly done: number; readonly counted: number }): string {
  return `${count.done} of ${count.counted} done`;
}

function weekReviewText(card: WeekReviewCard): string {
  const { facts } = card;
  const numbers = present([
    facts.workouts === null ? null : `workouts ${countText(facts.workouts)}`,
    facts.time === null
      ? null
      : `time ${durationText(facts.time.doneS)} of ${durationText(facts.time.plannedS)}`,
    facts.load === null ? null : `load ${facts.load}`,
    facts.form === null ? null : `Form ${signed(facts.form.first)} → ${signed(facts.form.last)}`,
  ]);
  const next = card.nextWeek.workouts.map(dayWorkoutText).join(", ");
  return `The app showed the athlete a week review for Training Week ${card.week} (${dayText(
    card.startDay,
  )} – ${dayText(card.endDay)})${numbers === "" ? "" : `: ${numbers}`}.${
    next === "" ? "" : ` Next week's longest workouts: ${next}.`
  } ${card.body === null ? "It had no note from you." : `Your note: ${card.body}`}`;
}

function syncProblemText(card: SyncProblemCard, timezone: string): string {
  const last =
    card.lastGoodSyncAt === null
      ? ""
      : ` The last good sync was ${cardTime(Date.parse(card.lastGoodSyncAt), timezone)}.`;
  return `The app told the athlete that ${
    card.cause === "sign-in-rejected"
      ? "intervals.icu stopped accepting their sign-in"
      : "intervals.icu has stopped syncing"
  }, so new rides and wellness are not arriving.${last}`;
}

const WORKOUT_CHANGE = { create: "new", change: "change to", delete: "delete" } as const;

function workoutChangeText(workout: WorkoutCard["workouts"][number]): string {
  return `${WORKOUT_CHANGE[workout.change]} ${workoutText(workout.name, workout.durationS)} on ${dayText(workout.date)}`;
}

function workoutCardText(card: WorkoutCard): string {
  return `The app showed the athlete a card with workout changes to send to intervals.icu: ${card.workouts
    .map(workoutChangeText)
    .join("; ")}.`;
}

function cardText(card: KnownCoachCard, timezone: string): string {
  switch (card.cardType) {
    case "ride-debrief": {
      const { title, facts } = card;
      const shape = present([
        title.durationS === null ? null : durationText(title.durationS),
        title.distanceM === null ? null : `${Math.round(title.distanceM / 1000)} km`,
      ]);
      const numbers = present([
        facts.load === null ? null : `load ${facts.load}`,
        facts.intensity === null ? null : `intensity ${facts.intensity.toFixed(2)}`,
        facts.averagePowerW === null ? null : `avg power ${facts.averagePowerW} W`,
        facts.averageHeartRateBpm === null ? null : `avg HR ${facts.averageHeartRateBpm} bpm`,
      ]);
      return `The app showed the athlete a ride debrief for ${title.name ?? "a ride"}${
        shape === "" ? "" : ` (${shape})`
      }${numbers === "" ? "" : `: ${numbers}`}. Your verdict: ${card.body}`;
    }
    case "morning-check": {
      const { facts } = card;
      const hrv = facts.hrv;
      const numbers = present([
        hrv === null
          ? null
          : `HRV ${hrv.ms} ms${
              hrv.changePercent === null ? "" : ` (${signed(hrv.changePercent)}% vs 28-day median)`
            }`,
        facts.sleepS === null ? null : `sleep ${durationText(facts.sleepS)}`,
        facts.form === null ? null : `Form ${signed(facts.form)}`,
        facts.restingHeartRateBpm === null ? null : `resting HR ${facts.restingHeartRateBpm} bpm`,
      ]);
      return `The app showed the athlete a morning check for today's ${workoutText(
        card.workout.name,
        card.workout.durationS,
      )}${numbers === "" ? "" : `: ${numbers}`}. ${
        card.body === null ? "It had no note from you." : `Your note: ${card.body}`
      }`;
    }
    case "missed-workout": {
      const missed = card.workouts
        .map((workout) => workoutText(workout.name, workout.durationS))
        .join(", ");
      const context = [
        card.week === null ? null : `This week: ${countText(card.week)}.`,
        card.next === null ? null : `Next workout: ${dayWorkoutText(card.next)}.`,
      ].filter((part): part is string => part !== null);
      return [
        `The app showed the athlete a missed-workout card: no ride synced for ${dayText(
          card.localDay,
        )}'s ${missed}.`,
        ...context,
      ].join(" ");
    }
    case "week-review":
      return weekReviewText(card);
    case "sync-problem":
      return syncProblemText(card, timezone);
    case "workout":
      return workoutCardText(card);
  }
}

function resolutionText(resolution: KnownCoachCardResolution): string {
  switch (resolution.answer) {
    case "ride-as-planned":
      return `Morning check: the athlete chose Ride as planned for ${workoutText(
        resolution.workout.name,
        resolution.workout.durationS,
      )}.`;
    case "not-now": {
      const { workout } = resolution;
      return `Workout change: the athlete chose Not now, so ${workout.name}${
        workout.date === null ? "" : ` on ${workout.date}`
      } stays ${durationText(workout.minutes * 60)} and the Plan is unchanged.`;
    }
    case "synced-again":
      return "Sync problem: intervals.icu is syncing again.";
    case "workout-sent":
    case "workout-canceled": {
      const texts = (workouts: typeof resolution.workouts) =>
        workouts.map(workoutChangeText).join("; ");
      const list = (sent: boolean | "unknown") =>
        texts(resolution.workouts.filter((workout) => workout.sent === sent)) || "nothing";
      const twice = texts(resolution.workouts.filter(({ isTwice }) => isTwice));
      return `Workout card: the athlete ${
        resolution.answer === "workout-sent" ? "sent" : "closed"
      } it. Sent: ${list(true)}. Not sent: ${list(false)}.${
        resolution.workouts.some(({ sent }) => sent === "unknown")
          ? ` Unknown, because intervals.icu gave no answer: ${list("unknown")}. It can be in the calendar, so look there before you prepare it again. In the first minute after the send, an empty calendar proves nothing, because the workout can still arrive.`
          : ""
      }${
        twice === ""
          ? ""
          : ` In the calendar two times, because a late write arrived: ${twice}. Tell the athlete, who can delete one of them in intervals.icu.`
      }`;
    }
  }
}

export function cardModelLine(card: KnownCoachCard, atMs: number, timezone: string): SessionLine {
  return {
    role: "user",
    content: `[Card ${cardTime(atMs, timezone)}] ${cardText(card, timezone)}`,
    ts: new Date(atMs).toISOString(),
  };
}

export function resolutionModelLine(
  resolution: KnownCoachCardResolution,
  atMs: number,
  timezone: string,
): SessionLine {
  return {
    role: "user",
    content: `[Card answered ${cardTime(atMs, timezone)}] ${resolutionText(resolution)}`,
    ts: new Date(atMs).toISOString(),
  };
}

import type { KnownCoachCard, KnownCoachCardResolution } from "@enduragent/coach-contract";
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

function cardText(card: KnownCoachCard): string {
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
  }
}

export function cardModelLine(card: KnownCoachCard, atMs: number, timezone: string): SessionLine {
  return {
    role: "user",
    content: `[Card ${cardTime(atMs, timezone)}] ${cardText(card)}`,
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

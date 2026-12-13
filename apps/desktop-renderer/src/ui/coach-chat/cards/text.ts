import type { KnownCoachCardResolution } from "@enduragent/coach-contract";
import type { Phrasebook } from "@enduragent/i18n/messages";
import { usePhrasebook } from "@enduragent/i18n/react";
import { dateKeyOf } from "../../../coach-chat/rows";
import { useEnduragentStore } from "../../../state/store";
import { usePlanDate } from "../../plan-date";

export interface CardText {
  readonly say: Phrasebook["say"];
  duration(seconds: number): string;
  compactDuration(seconds: number): string;
  minutes(minutes: number): string;
  distance(metres: number): string;
  clock(ms: number): string;
  integer(value: number): string;
  intensity(value: number): string;
  watts(value: number): string;
  bpm(value: number): string;
  signed(value: number): string;
  signedPercent(value: number): string;
  weekday(day: string): string;
  shortWeekday(day: string): string;
  weekdayDayMonth(day: string): string;
  list(values: readonly string[]): string;
}

export function localDayOfTime(ms: number): string {
  const date = new Date(ms);
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function isBefore(day: string, today: string): boolean {
  return dateKeyOf(day) < dateKeyOf(today);
}

export interface CardView {
  readonly cardId: string;
  readonly localDay: string;
  readonly occurredAtMs: number;
  readonly resolution: KnownCoachCardResolution | null;
  readonly resolvedAtMs: number | null;
}

export function useDayPassed(localDay: string): boolean {
  return useEnduragentStore((store) => {
    const today = store.coachChat.state?.today;
    return today !== undefined && isBefore(localDay, today);
  });
}

export function askTheCoach(draft: string): void {
  useEnduragentStore.getState().requestComposerPrefill(draft);
}

export function useCardText(): CardText {
  const { say, format } = usePhrasebook();
  const planDate = usePlanDate();
  const integer = (value: number): string =>
    format.number(Math.round(value), { maximumFractionDigits: 0 });
  const minutes = (total: number): string => {
    const rounded = Math.max(0, Math.round(total));
    const hours = Math.floor(rounded / 60);
    return hours === 0
      ? say("coachChat.card.duration.minutes", { minutes: integer(rounded) })
      : say("coachChat.card.duration.hoursMinutes", {
          hours: integer(hours),
          minutes: integer(rounded % 60),
        });
  };
  const compactMinutes = (total: number): string => {
    const rounded = Math.max(0, Math.round(total));
    const hours = Math.floor(rounded / 60);
    if (hours === 0) return say("coachChat.card.duration.minutes", { minutes: integer(rounded) });
    return rounded % 60 === 0
      ? say("coachChat.card.duration.hoursCompact", { hours: integer(hours) })
      : say("coachChat.card.duration.hoursMinutesCompact", {
          hours: integer(hours),
          minutes: format.number(rounded % 60, { minimumIntegerDigits: 2 }),
        });
  };
  return {
    say,
    duration: (seconds) => minutes(seconds / 60),
    compactDuration: (seconds) => compactMinutes(seconds / 60),
    minutes,
    distance: (metres) =>
      say("activity.review.stats.kilometres", {
        kilometres: format.number(metres / 1000, { maximumFractionDigits: 0 }),
      }),
    clock: (ms) => format.date(new Date(ms), { hour: "numeric", minute: "2-digit" }),
    integer,
    intensity: (value) =>
      format.number(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    watts: (value) => say("activity.review.stats.watts", { watts: integer(value) }),
    bpm: (value) => say("activity.review.stats.bpm", { bpm: integer(value) }),
    signed: (value) =>
      format.number(value, { signDisplay: "exceptZero", maximumFractionDigits: 0 }),
    signedPercent: (value) =>
      format.number(value / 100, {
        style: "percent",
        signDisplay: "exceptZero",
        maximumFractionDigits: 0,
      }),
    weekday: (day) => planDate(day, { weekday: "long" }),
    shortWeekday: (day) => planDate(day, { weekday: "short" }),
    weekdayDayMonth: (day) => planDate(day, { weekday: "short", day: "numeric", month: "short" }),
    list: (values) => format.list(values, { type: "conjunction" }),
  };
}

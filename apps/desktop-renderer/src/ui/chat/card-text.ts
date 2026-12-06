import type { Phrasebook } from "@enduragent/i18n/messages";
import { usePhrasebook } from "@enduragent/i18n/react";
import { usePlanDate } from "../plan-date";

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
  weekday(dateKey: number): string;
  shortWeekday(dateKey: number): string;
  weekdayDayMonth(dateKey: number): string;
  list(values: readonly string[]): string;
}

export function dateKeyOf(localDay: string): number {
  return Number(localDay.replaceAll("-", ""));
}

function civilDay(dateKey: number): string {
  const day = String(dateKey).padStart(8, "0");
  return `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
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
      ? say("chat.card.duration.minutes", { minutes: integer(rounded) })
      : say("chat.card.duration.hoursMinutes", {
          hours: integer(hours),
          minutes: integer(rounded % 60),
        });
  };
  const compactMinutes = (total: number): string => {
    const rounded = Math.max(0, Math.round(total));
    const hours = Math.floor(rounded / 60);
    if (hours === 0) return say("chat.card.duration.minutes", { minutes: integer(rounded) });
    return rounded % 60 === 0
      ? say("chat.card.duration.hoursCompact", { hours: integer(hours) })
      : say("chat.card.duration.hoursMinutesCompact", {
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
    weekday: (dateKey) => planDate(civilDay(dateKey), { weekday: "long" }),
    shortWeekday: (dateKey) => planDate(civilDay(dateKey), { weekday: "short" }),
    weekdayDayMonth: (dateKey) =>
      planDate(civilDay(dateKey), { weekday: "short", day: "numeric", month: "short" }),
    list: (values) => format.list(values, { type: "conjunction" }),
  };
}

import { CHAT_PER_REQUEST_TIMEOUT_MS } from "../reference/sync/intervals-client-factory.js";
import type { Change, Record, UnansweredWrite } from "./record.js";

const LATE_WRITE_MS = 2 * CHAT_PER_REQUEST_TIMEOUT_MS;

export const waitStart = (unansweredAtMs: number | undefined, now: number): number =>
  unansweredAtMs === undefined || unansweredAtMs > now ? now : unansweredAtMs;

export const waitLeft = (startMs: number, now: number): number =>
  Math.max(0, startMs + LATE_WRITE_MS - now);

function daysOf(change: Change): string[] {
  if (change.kind === "add") return [change.prepared.date];
  const { date } = change.reviewed;
  return change.kind === "edit" ? [date, change.desired.date] : [date];
}

export function unansweredOn(record: Record | undefined, pending: readonly Change[]) {
  const days = new Set(pending.flatMap(daysOf));
  return (record?.unanswered ?? []).filter(
    (write) =>
      write.days.some((day) => days.has(day)) &&
      (record?.account === undefined || write.account === record.account),
  );
}

export function unansweredAfterClose(
  { account, state, unanswered = [] }: Record,
  now: number,
  today: string,
): UnansweredWrite[] {
  const writes = unanswered.filter(({ days }) => days.some((day) => day >= today));
  if (state.kind !== "uncertain") return writes;
  const { attempting } = state;
  const externalId = attempting.kind === "add" ? attempting.recoveryIdentity : undefined;
  const atMs = waitStart(state.unansweredAtMs, now);
  return [...writes, { account, days: daysOf(attempting), atMs, externalId }];
}

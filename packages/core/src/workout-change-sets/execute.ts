import { randomUUID } from "node:crypto";
import type { Phrasebook } from "@enduragent/i18n/messages";
import {
  normalizeJson,
  readDay,
  readEvent,
  sameSnapshot,
  snapshot,
  write,
  type CalendarClient,
} from "./calendar.js";
import type { Notice, Payload, Record } from "./record.js";
import { renderNotice, successes } from "./review.js";
import type { openStore } from "./store.js";
import type { Outcome } from "./service.js";

export function rollback(
  record: Record,
  state: Extract<Record["state"], { kind: "staged" | "incomplete" }>,
): Record {
  const settledTurns = [...record.settledTurns, state.turnId];
  return state.prior === undefined
    ? {
        ...record,
        settledTurns,
        state: { kind: "abandoned", finished: state.finished, delivery: randomUUID() },
      }
    : { ...record, settledTurns, revision: state.prior.revision, state: state.prior.state };
}

export function createExecution(input: {
  readonly client: CalendarClient;
  readonly store: Awaited<ReturnType<typeof openStore>>;
  readonly save: (record: Record, state: Record["state"]) => Promise<Record>;
  readonly verifyAccount: () => Promise<void>;
}) {
  const { client, store, save, verifyAccount } = input;
  async function execute(record: Record, payload: Payload, book: Phrasebook): Promise<Outcome> {
    let remaining = [...payload.pending];
    const finished = [...payload.finished];
    for (const change of payload.pending) {
      remaining = remaining.slice(1);
      const attemptId = randomUUID();
      await save(record, {
        kind: "executing",
        ...payload,
        pending: remaining,
        finished: [...finished],
        attempting: change,
        attemptId,
      });
      const result = await write(client, change);
      if (result.kind === "uncertain") {
        const notice: Notice = { kind: "uncertain", change };
        await save(record, {
          kind: "uncertain",
          ...payload,
          pending: remaining,
          finished,
          attempting: change,
          attemptId,
          notice,
          delivery: randomUUID(),
          tokenDigest: null,
        });
        return {
          kind: "uncertain",
          text: `${successes(finished, book)}${renderNotice(notice, book)}`,
        };
      }
      if (result.kind === "rejected") {
        const notice: Notice = { kind: "rejected", change };
        await save(record, {
          kind: "retry-ready",
          ...payload,
          pending: [change, ...remaining],
          finished,
          notice,
          delivery: randomUUID(),
        });
        return {
          kind: "partial",
          text: `${successes(finished, book)}${renderNotice(notice, book)}`,
        };
      }
      finished.push({ kind: "confirmed-write", change, eventId: result.eventId });
      await save(record, {
        kind: "preflighting",
        ...payload,
        pending: remaining,
        finished: [...finished],
      });
    }
    await save(record, { kind: "completed", finished });
    return {
      kind: "completed",
      text: `${successes(finished, book)}${book.say("workouts.outcome.complete")}`,
    };
  }
  async function recoverRecords(): Promise<void> {
    await verifyAccount();
    for (const record of store.records.values()) {
      const state = record.state;
      if (state.kind === "staged" || state.kind === "incomplete") {
        await store.save(rollback(record, state));
      } else if (state.kind === "preflighting") {
        await save(
          record,
          state.pending.length === 0
            ? { kind: "completed", finished: state.finished }
            : {
                ...state,
                kind: "retry-ready",
                delivery: randomUUID(),
                notice: { kind: "recoveredStopped" },
              },
        );
      } else if (state.kind === "executing" || state.kind === "uncertain") {
        const uncertain = {
          ...state,
          kind: "uncertain" as const,
          notice: { kind: "recoveredUncertain" as const },
          delivery: randomUUID(),
          tokenDigest: null,
        };
        await save(record, uncertain);
        const change = state.attempting;
        try {
          let found: number | undefined;
          if (change.kind === "add") {
            const matches = (await readDay(client, change.prepared.date)).filter(
              (event) => event.externalId === change.recoveryIdentity,
            );
            const match = matches.length === 1 ? matches[0] : undefined;
            if (match !== undefined) {
              const expected = {
                eventId: match.id,
                date: change.prepared.date,
                name: change.prepared.name,
                durationSeconds: change.prepared.durationSeconds,
                description: change.prepared.description.replace(/\r\n/g, "\n"),
                trainingLoad: change.prepared.trainingLoad,
                structure: normalizeJson(change.prepared.structure),
              };
              if (sameSnapshot(snapshot(match), expected)) found = match.id;
            }
          } else if (change.kind === "edit") {
            const event = await readEvent(client, change.reviewed.eventId);
            if (sameSnapshot(snapshot(event), change.desired)) found = event.id;
          }
          if (change.kind === "delete") {
            const observed = await client.events.get(change.reviewed.eventId);
            if (!observed.ok && observed.error.kind === "NotFound") found = change.reviewed.eventId;
          }
          if (found !== undefined) {
            const finished = [
              ...state.finished,
              { kind: "observed-desired-state" as const, change, eventId: found },
            ];
            await save(
              record,
              state.pending.length === 0
                ? { kind: "completed", finished }
                : {
                    kind: "retry-ready",
                    pending: state.pending,
                    finished,
                    context: state.context,
                    notice:
                      change.kind === "delete"
                        ? { kind: "recoveredDeleteAbsent", change }
                        : { kind: "recoveredObserved" },
                    delivery: randomUUID(),
                  },
            );
          }
        } catch {
          continue;
        }
      }
    }
  }
  return { execute, recoverRecords };
}

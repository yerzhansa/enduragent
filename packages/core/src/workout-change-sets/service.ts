import { randomUUID } from "node:crypto";
import type {
  PendingWorkoutItem,
  PreparationResult,
  WorkoutPreparationPort,
} from "@enduragent/engine";
import { readDay, snapshot, type CalendarClient } from "./calendar.js";
import { preparePending } from "./preparation.js";
import {
  preparationSchema,
  type Change,
  type DecidedSet,
  type Payload,
  type Record,
  type Snapshot,
} from "./record.js";

export function dayOf(change: Change): string {
  if (change.kind === "add") return change.prepared.date;
  return change.kind === "edit" ? change.desired.date : change.reviewed.date;
}

export async function contextFor(
  client: CalendarClient,
  changes: readonly Change[],
): Promise<Snapshot[]> {
  const targets = new Set(
    changes.flatMap((change) => (change.kind === "add" ? [] : [change.reviewed.eventId])),
  );
  const dates = new Set(changes.map(dayOf));
  const context: Snapshot[] = [];
  for (const date of dates) {
    for (const event of await readDay(client, date)) {
      if (event.category === "WORKOUT" && !targets.has(event.id)) context.push(snapshot(event));
    }
  }
  return context;
}

type PrepareRequest = Parameters<WorkoutPreparationPort["prepare"]>[0];

export interface PreparationHost {
  readonly records: ReadonlyMap<string, Record>;
  readonly save: (record: Record, state: Record["state"]) => Promise<Record>;
  readonly serial: <T>(action: () => Promise<T>) => Promise<T>;
  readonly today: () => string;
  readonly turnKey: (request: { readonly turnId: string; readonly attemptId?: string }) => string;
  readonly beforeRead: (record: Record | undefined) => Promise<string | undefined>;
  readonly beforePrepare: (request: PrepareRequest) => Promise<PreparationResult | undefined>;
  readonly connect: (
    previous: Record | undefined,
  ) => Promise<{ readonly account?: string; readonly client: CalendarClient | null }>;
  readonly contextFor: (
    changes: readonly Change[],
    client: CalendarClient | null,
  ) => Promise<Pick<Payload, "context" | "daysRead">>;
  readonly committed: (
    record: Record,
    state: Extract<Record["state"], { kind: "staged" }>,
    turnId: string,
  ) => Partial<Record>;
}

function unpostedOf({ setId, card, state, unposted }: Record): DecidedSet[] | undefined {
  const decided =
    card !== undefined &&
    card.resultPosted !== true &&
    (state.kind === "completed" || state.kind === "canceled")
      ? [{ setId, card, state }]
      : [];
  const all = [...(unposted ?? []), ...decided];
  return all.length === 0 ? undefined : all;
}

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

export function createPreparation(host: PreparationHost): WorkoutPreparationPort {
  const { records, save, serial } = host;
  return {
    readPending: (request) =>
      serial(async () => {
        const record = records.get(request.chatId);
        const refused = await host.beforeRead(record);
        const state = record?.state;
        if (
          record === undefined ||
          state === undefined ||
          state.kind === "completed" ||
          state.kind === "canceled" ||
          state.kind === "abandoned"
        )
          return { kind: "none" };
        if (refused !== undefined) return { kind: "unavailable", reason: refused };
        if (
          state.kind !== "review-ready" &&
          state.kind !== "retry-ready" &&
          state.kind !== "awaiting-approval" &&
          state.kind !== "blocked"
        )
          return {
            kind: "unavailable",
            reason: "The pending proposal cannot be revised in its current state.",
          };
        const changes: PendingWorkoutItem[] = state.pending.map((change) => {
          switch (change.kind) {
            case "add":
              return { id: change.id, change: change.prepared };
            case "edit":
              return {
                id: change.id,
                change: {
                  kind: "edit",
                  eventId: change.reviewed.eventId,
                  patch: change.patch,
                  ...(change.requestedDurationSeconds === undefined
                    ? {}
                    : { requestedDurationSeconds: change.requestedDurationSeconds }),
                  ...(change.reviewStructure === undefined
                    ? {}
                    : { reviewStructure: change.reviewStructure }),
                },
                reviewed: change.reviewed,
                desired: change.desired,
              };
            case "delete":
              return {
                id: change.id,
                change: { kind: "delete", eventId: change.reviewed.eventId },
                reviewed: change.reviewed,
              };
          }
        });
        return structuredClone({
          kind: "pending",
          reference: { setId: record.setId, revision: record.revision },
          changes,
          completedCount: state.finished.length,
        });
      }),
    prepare: (request) =>
      serial(async () => {
        const turnId = host.turnKey(request);
        const answer = await host.beforePrepare(request);
        if (answer !== undefined) return answer;
        const previous = records.get(request.chatId);
        if (previous?.settledTurns.includes(turnId))
          return { kind: "refused", message: "This preparation turn is already settled." };
        if (previous?.state.kind === "uncertain" || previous?.state.kind === "executing")
          return {
            kind: "refused",
            message: "Resolve the uncertain calendar result before preparing more changes.",
          };
        if (
          (previous?.state.kind === "staged" || previous?.state.kind === "incomplete") &&
          previous.state.turnId === turnId
        ) {
          await save(previous, {
            kind: "incomplete",
            turnId,
            finished: previous.state.finished,
            prior: previous.state.prior,
          });
          return {
            kind: "incomplete",
            message:
              "Multiple proposals were submitted in one turn. Prepare the complete set again in a new turn.",
          };
        }
        const active =
          previous !== undefined &&
          (previous.state.kind === "review-ready" ||
            previous.state.kind === "retry-ready" ||
            previous.state.kind === "awaiting-approval" ||
            previous.state.kind === "blocked")
            ? previous.state
            : undefined;
        try {
          const link = await host.connect(previous);
          const preparation = preparationSchema.parse(request.preparation);
          if (preparation.kind === "incomplete" && active !== undefined)
            return {
              kind: "refused",
              message: "The revision could not be prepared; the previous proposal is unchanged.",
            };
          if (preparation.kind === "revise" || preparation.kind === "replace") {
            if (
              active === undefined ||
              previous === undefined ||
              preparation.base.setId !== previous.setId ||
              preparation.base.revision !== previous.revision
            )
              return {
                kind: "refused",
                message: "The pending proposal changed. Read it again before preparing a revision.",
              };
          } else if (preparation.kind === "complete" && active !== undefined) {
            return {
              kind: "refused",
              message:
                "A proposal is already pending. Read it and use a targeted revision or explicit whole-set replacement.",
            };
          }
          const retain = previous !== undefined && active !== undefined;
          const finished = retain ? active.finished : [];
          const prior = retain ? { revision: previous.revision, state: active } : undefined;
          const record: Record = {
            version: 1,
            account: retain ? previous.account : link.account,
            chatId: request.chatId,
            setId: retain ? previous.setId : randomUUID(),
            revision: (previous?.revision ?? 0) + 1,
            settledTurns: previous?.settledTurns ?? [],
            card: retain ? previous.card : undefined,
            unposted: previous === undefined || retain ? previous?.unposted : unpostedOf(previous),
            unanswered: previous?.unanswered,
            state: { kind: "incomplete", turnId, finished, prior },
          };
          if (preparation.kind === "incomplete") {
            await save(record, record.state);
            return { kind: "incomplete", message: preparation.reason };
          }
          const prepared = await preparePending({
            preparation,
            previous: active?.pending ?? [],
            client: link.client,
            today: host.today(),
          });
          await save(record, {
            kind: "staged",
            turnId,
            pending: prepared.pending,
            finished,
            ...(await host.contextFor(prepared.pending, link.client)),
            notice: prepared.notice,
            prior,
            account: link.account,
          });
          return { kind: "prepared", changeCount: prepared.pending.length };
        } catch (error) {
          return {
            kind: "refused",
            message:
              error instanceof Error
                ? error.message
                : "The complete proposal could not be verified.",
          };
        }
      }),
    settleTurn: (request) =>
      serial(async () => {
        const turnId = host.turnKey(request);
        const record = records.get(request.chatId);
        if (!record || record.settledTurns.includes(turnId)) return;
        const state = record.state;
        if ((state.kind !== "staged" && state.kind !== "incomplete") || state.turnId !== turnId)
          return;
        if (state.kind === "staged" && request.outcome === "commit")
          await save(
            {
              ...record,
              settledTurns: [...record.settledTurns, turnId],
              ...host.committed(record, state, request.turnId),
            },
            {
              kind: "review-ready",
              pending: state.pending,
              finished: state.finished,
              context: state.context,
              daysRead: state.daysRead,
              notice: state.notice,
              delivery: randomUUID(),
            },
          );
        else {
          const before = rollback(record, state);
          await save(before, before.state);
        }
      }),
  };
}

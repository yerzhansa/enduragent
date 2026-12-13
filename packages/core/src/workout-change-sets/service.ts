import { randomBytes, randomUUID } from "node:crypto";
import { workoutPhrasebook, workoutProblemKind } from "./copy.js";
import { WorkoutChangeError } from "./error.js";
import { createExecution, rollback } from "./execute.js";
import type {
  PendingWorkoutItem,
  PreparationResult,
  WorkoutPreparationPort,
} from "@enduragent/engine";
import {
  accountIdentity,
  desired,
  eligible,
  readDay,
  readEvent,
  sameSnapshot,
  snapshot,
  today,
  type CalendarClient,
} from "./calendar.js";
import {
  preparationSchema,
  type Change,
  type DecidedSet,
  type Notice,
  type Payload,
  type Record,
  type Snapshot,
} from "./record.js";
import {
  renderNotice,
  renderReview,
  renderReviewDocument,
  reviewCounts,
  successes,
} from "./review.js";
import type { WorkoutReviewPresentation } from "./presentation.js";
import { digest, openStore } from "./store.js";
import { preparePending } from "./preparation.js";

export interface ReviewDelivery {
  readonly handle: string | null;
  readonly text: string;
  readonly presentation: WorkoutReviewPresentation;
}
export interface ArmedControl {
  readonly token: string;
  readonly kind: "approval" | "retry" | "dismiss";
  readonly prompt: string;
}
export type Action = {
  readonly kind: "approve" | "retry-remaining" | "cancel";
  readonly token: string;
};
export type Outcome = {
  readonly kind:
    | "completed"
    | "partial"
    | "refresh-required"
    | "uncertain"
    | "blocked"
    | "canceled"
    | "invalid-action";
  readonly text: string;
};
export interface WorkoutChangeSets {
  readonly preparation: WorkoutPreparationPort;
  review(input: {
    readonly chatId: string;
    readonly language: string;
    readonly redisplay?: boolean;
  }): Promise<ReviewDelivery | null>;
  acknowledgeDelivery(input: {
    readonly chatId: string;
    readonly delivery: string;
    readonly language?: string;
  }): Promise<ArmedControl | null>;
  resolve(input: {
    readonly chatId: string;
    readonly action: Action;
    readonly language: string;
  }): Promise<Outcome>;
  discard(input: { readonly chatId: string }): Promise<void>;
  recover(): Promise<void>;
  close(): Promise<void>;
}

export interface WorkoutChangeSetDecision {
  readonly decision: "approved" | "rejected";
  readonly workoutCount: number;
}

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

/** A decided set whose card or result is not in the conversation yet outlives the next set. */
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

export async function openWorkoutChangeSets(input: {
  readonly dataDir: string;
  readonly client: CalendarClient;
  readonly timezone: string;
  readonly onDecision?: (decision: WorkoutChangeSetDecision) => void;
}): Promise<WorkoutChangeSets> {
  const account = await accountIdentity(input.client);
  const store = await openStore(input.dataDir, account);
  let queue: Promise<unknown> = Promise.resolve();
  let closed = false;
  function serial<T>(action: () => Promise<T>): Promise<T> {
    const next = queue.then(() => {
      if (closed) throw new Error("Workout approval service is closed.");
      return action();
    });
    queue = next.catch((error: unknown) => error);
    return next;
  }
  async function verifyAccount(): Promise<void> {
    if ((await accountIdentity(input.client)) !== account)
      throw new WorkoutChangeError(
        "accountChanged",
        "The calendar account changed; this approval cannot be used.",
      );
  }
  async function save(record: Record, state: Record["state"]): Promise<Record> {
    const next = { ...record, state };
    await store.save(next);
    return next;
  }
  function future(date: string): void {
    if (date < today(input.timezone))
      throw new WorkoutChangeError("pastProtected", "Past workout dates are protected.");
  }
  async function preflight(payload: Payload): Promise<{ payload: Payload; changed: boolean }> {
    await verifyAccount();
    const pending: Change[] = [];
    const differences: { before: Snapshot; after: Snapshot }[] = [];
    for (const change of payload.pending) {
      if (change.kind === "add") {
        future(change.prepared.date);
        pending.push(change);
        continue;
      }
      const event = await readEvent(input.client, change.reviewed.eventId);
      eligible(event, today(input.timezone));
      const current = snapshot(event);
      if (!sameSnapshot(change.reviewed, current))
        differences.push({ before: change.reviewed, after: current });
      if (change.kind === "edit") {
        const next = desired(change, current);
        future(next.date);
        pending.push({ ...change, reviewed: current, desired: next });
      } else pending.push({ ...change, reviewed: current });
    }
    return {
      changed: differences.length > 0,
      payload: {
        ...payload,
        pending,
        context: await contextFor(input.client, pending),
        notice: differences.length
          ? { kind: "changed", differences, additional: payload.finished.length > 0 }
          : payload.notice,
      },
    };
  }
  const { execute, recoverRecords } = createExecution({
    client: input.client,
    store,
    save,
    verifyAccount,
  });
  const service: WorkoutChangeSets = {
    preparation: createPreparation({
      records: store.records,
      save,
      serial,
      today: () => today(input.timezone),
      connect: async () => {
        await verifyAccount();
        return { account, client: input.client };
      },
      turnKey: (request) => request.turnId,
      beforeRead: async () => {
        await verifyAccount();
        return undefined;
      },
      beforePrepare: async () => undefined,
      committed: () => ({}),
      contextFor: async (changes) => ({ context: await contextFor(input.client, changes) }),
    }),
    review: (request) =>
      serial(async () => {
        const book = await workoutPhrasebook(request.language);
        const record = store.records.get(request.chatId);
        if (!record) return null;
        const state = record.state;
        if (request.redisplay && (state.kind === "completed" || state.kind === "canceled"))
          return {
            handle: null,
            text: `${successes(state.finished, book)}${book.say(state.kind === "completed" ? "workouts.outcome.complete" : "workouts.outcome.canceled")}`,
            presentation: { kind: "text" },
          };
        if (state.kind === "uncertain" || state.kind === "blocked") {
          if (state.delivery === null && !request.redisplay) return null;
          const delivery = state.delivery ?? randomUUID();
          if (state.delivery === null)
            await save(record, { ...state, delivery, tokenDigest: null });
          return {
            handle: delivery,
            text: `${successes(state.finished, book)}${renderNotice(state.notice, book)}`,
            presentation: { kind: "text" },
          };
        }
        if (state.kind === "abandoned") {
          if (state.delivery === null && !request.redisplay) return null;
          return {
            handle: state.delivery,
            text: `${successes(state.finished, book)}${book.say("workouts.outcome.incomplete")}`,
            presentation: { kind: "text" },
          };
        }
        if (state.kind === "awaiting-approval" && request.redisplay) {
          const delivery = randomUUID();
          await save(record, {
            kind: state.mode === "retry" ? "retry-ready" : "review-ready",
            pending: state.pending,
            finished: state.finished,
            context: state.context,
            notice: state.notice,
            delivery,
          });
          return {
            handle: delivery,
            text: renderReview(state, book),
            presentation: { kind: "cards", document: renderReviewDocument(state, book) },
          };
        }
        if (state.kind !== "review-ready" && state.kind !== "retry-ready") return null;
        return {
          handle: state.delivery,
          text: renderReview(state, book),
          presentation: { kind: "cards", document: renderReviewDocument(state, book) },
        };
      }),
    acknowledgeDelivery: (request) =>
      serial(async () => {
        const book = await workoutPhrasebook(request.language ?? "en");
        const record = store.records.get(request.chatId);
        if (record?.state.kind === "abandoned" && record.state.delivery === request.delivery) {
          await save(record, { ...record.state, delivery: null });
          return null;
        }
        if (
          (record?.state.kind === "blocked" || record?.state.kind === "uncertain") &&
          record.state.delivery === request.delivery
        ) {
          const token = randomBytes(24).toString("base64url");
          await save(record, { ...record.state, delivery: null, tokenDigest: digest(token) });
          return { token, kind: "dismiss", prompt: book.say("workouts.approval.dismissPrompt") };
        }
        if (
          !record ||
          (record.state.kind !== "review-ready" && record.state.kind !== "retry-ready") ||
          record.state.delivery !== request.delivery
        )
          return null;
        await verifyAccount();
        const state = record.state;
        const token = randomBytes(24).toString("base64url");
        const kind = state.kind === "retry-ready" ? "retry" : "approval";
        await save(record, {
          kind: "awaiting-approval",
          pending: state.pending,
          finished: state.finished,
          context: state.context,
          notice: state.notice,
          mode: kind,
          tokenDigest: digest(token),
        });
        return {
          token,
          kind,
          prompt: `${reviewCounts(state, book)}\n${book.say(
            kind === "retry" ? "workouts.approval.retryPrompt" : "workouts.approval.applyPrompt",
          )}`,
        };
      }),
    resolve: (request) =>
      serial(async () => {
        const book = await workoutPhrasebook(request.language);
        const record = store.records.get(request.chatId);
        if (
          (record?.state.kind === "blocked" || record?.state.kind === "uncertain") &&
          record.state.tokenDigest === digest(request.action.token) &&
          request.action.kind === "cancel"
        ) {
          await save(record, { kind: "canceled", finished: record.state.finished });
          return {
            kind: "canceled",
            text: `${successes(record.state.finished, book)}${book.say("workouts.outcome.canceled")}`,
          };
        }
        if (
          !record ||
          record.state.kind !== "awaiting-approval" ||
          record.state.tokenDigest !== digest(request.action.token)
        ) {
          const currentProposal =
            record?.state.kind === "review-ready" ||
            record?.state.kind === "retry-ready" ||
            record?.state.kind === "awaiting-approval";
          return {
            kind: "invalid-action",
            text: book.say(
              currentProposal
                ? "workouts.outcome.supersededApproval"
                : "workouts.outcome.invalidAction",
            ),
          };
        }
        const state = record.state;
        if (request.action.kind === "cancel") {
          await save(record, { kind: "canceled", finished: state.finished });
          if (state.mode === "approval")
            input.onDecision?.({ decision: "rejected", workoutCount: state.pending.length });
          return {
            kind: "canceled",
            text: `${successes(state.finished, book)}${book.say("workouts.outcome.canceled")}`,
          };
        }
        if (
          (state.mode === "approval" && request.action.kind !== "approve") ||
          (state.mode === "retry" && request.action.kind !== "retry-remaining")
        )
          return { kind: "invalid-action", text: book.say("workouts.outcome.wrongAction") };
        const claimed = await save(
          { ...record, revision: record.revision + 1 },
          {
            kind: "preflighting",
            pending: state.pending,
            finished: state.finished,
            context: state.context,
            notice: state.notice,
          },
        );
        if (state.mode === "approval")
          input.onDecision?.({ decision: "approved", workoutCount: state.pending.length });
        let checked: Awaited<ReturnType<typeof preflight>>;
        try {
          checked = await preflight({
            pending: state.pending,
            finished: state.finished,
            context: state.context,
            notice: state.notice,
          });
        } catch (error) {
          const notice: Notice = { kind: "blocked", reason: workoutProblemKind(error) };
          await save(claimed, {
            kind: "blocked",
            pending: state.pending,
            finished: state.finished,
            context: state.context,
            notice,
            delivery: randomUUID(),
            tokenDigest: null,
          });
          return {
            kind: "blocked",
            text: `${successes(state.finished, book)}${renderNotice(notice, book)} ${book.say(state.finished.length ? "workouts.outcome.noAdditional" : "workouts.outcome.noChanges")}`,
          };
        }
        if (checked.changed) {
          await save(
            { ...claimed, revision: claimed.revision + 1 },
            {
              kind: state.mode === "retry" ? "retry-ready" : "review-ready",
              ...checked.payload,
              delivery: randomUUID(),
            },
          );
          return {
            kind: "refresh-required",
            text: `${successes(state.finished, book)}${renderNotice(checked.payload.notice, book)} ${book.say("workouts.outcome.refresh")}`,
          };
        }
        return execute(claimed, checked.payload, book);
      }),
    discard: (request) =>
      serial(async () => {
        const record = store.records.get(request.chatId);
        if (
          record !== undefined &&
          (record.state.kind === "review-ready" ||
            record.state.kind === "retry-ready" ||
            record.state.kind === "awaiting-approval" ||
            record.state.kind === "blocked")
        )
          await save(record, { kind: "canceled", finished: record.state.finished });
      }),
    recover: () => serial(recoverRecords),
    async close() {
      await queue;
      closed = true;
      store.close();
    },
  };
  try {
    await service.recover();
  } catch (error) {
    await service.close();
    throw error;
  }
  return service;
}

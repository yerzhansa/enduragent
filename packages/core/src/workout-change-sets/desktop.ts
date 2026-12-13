import { randomUUID } from "node:crypto";
import type { UsageEvent, WorkoutCardView, WorkoutDelivery } from "@enduragent/coach-contract";
import type { Preparation, WorkoutPreparationPort } from "@enduragent/engine";
import { todayInTZ } from "@enduragent/engine/sport";
import {
  accountIdentity,
  desired,
  eligible,
  findEvent,
  lookForWrite,
  readDay,
  sameSnapshot,
  snapshot,
  write,
  type CalendarClient,
} from "./calendar.js";
import { WorkoutChangeError } from "./error.js";
import { rollback } from "./execute.js";
import { unansweredAfterClose, unansweredOn, waitLeft, waitStart } from "./late-write.js";
import type {
  CardNote,
  Change,
  DecidedSet,
  Notice,
  Payload,
  Record,
  RecordInput,
} from "./record.js";
import { contextFor, createPreparation, dayOf } from "./service.js";
import { DESKTOP_CHAT_ID, openDesktopStore } from "./store.js";

export type WorkoutPress = "send" | "retry-remaining" | "check-again" | "cancel" | "dismiss";

export interface CardWorkout {
  readonly change: Change;
  readonly delivery: WorkoutDelivery;
  readonly isTwice?: true;
}

export interface OpenWorkoutCard {
  readonly setId: string;
  readonly revision: number;
  readonly changes: readonly CardWorkout[];
  readonly state: WorkoutCardView["state"];
}

export interface UnpostedCard {
  readonly setId: string;
  readonly turnId: string;
  readonly changes: readonly CardWorkout[];
  readonly posted: boolean;
  readonly result: "sent" | "canceled" | null;
}

export type PressResult =
  | { readonly status: "refused"; readonly reason: "gone" | "changed" }
  | { readonly status: "accepted"; readonly run: () => Promise<LookAgain | undefined> };

export interface LookAgain {
  readonly inMs: number;
  readonly start: () => Promise<PressResult>;
}

export interface DesktopWorkoutSet {
  readonly preparation: WorkoutPreparationPort;
  read(): OpenWorkoutCard | null;
  press(input: {
    readonly setId: string;
    readonly revision: number;
    readonly press: WorkoutPress;
  }): Promise<PressResult>;
  checkAccount(): Promise<void>;
  unposted(): readonly UnpostedCard[];
  posted(setId: string, atMs: number, result: UnpostedCard["result"]): Promise<void>;
  closePostedBefore(beforeMs: number): Promise<"closed" | "sending">;
}

export interface DesktopWorkoutSetInput {
  readonly dataDir: string;
  readonly client: () => CalendarClient | null;
  readonly timezone: () => string;
  readonly now: () => number;
  readonly changed: () => void;
  readonly record: (event: UsageEvent) => void;
}

type Link =
  | { readonly kind: "open"; readonly client: CalendarClient; readonly account: string }
  | { readonly kind: "not-connected" | "unreachable" | "other-account" };
type State = Record["state"];
type StateInput = RecordInput["state"];
type Unsure = Extract<State, { kind: "uncertain" }>;
type Looked =
  | { readonly kind: "settled"; readonly payload: Payload }
  | { readonly kind: "unknown"; readonly waitMs?: number };
type Expiry = Extract<WorkoutCardView["state"], { kind: "expired" }>["cause"];

const FITTING: { readonly [kind in "ready" | "partial" | "unsure" | "expired"]: WorkoutPress[] } = {
  ready: ["send", "cancel"],
  partial: ["retry-remaining", "dismiss"],
  unsure: ["check-again", "dismiss"],
  expired: ["dismiss"],
};
const BLOCKED: { readonly [reason in WorkoutChangeError["reason"]]: Expiry } = {
  pastProtected: "past",
  cannotVerify: "deleted",
  coachOnly: "not-ours",
  workoutOnly: "not-ours",
  accountChanged: "account-changed",
};
const STILL_SENDING =
  "The waiting workout card is busy with intervals.icu. Ask the athlete to wait until it is done.";
const CLOSE_FIRST =
  "The athlete must press Dismiss or Cancel on the waiting workout card before you can prepare this. Tell them so.";
const NEW_SET_CLOSES =
  "The waiting workout card can no longer be sent, and nothing of it was sent. Prepare a new complete set, which closes it.";

function openChanges(state: State): readonly Change[] {
  if (!("context" in state)) return [];
  return "attempting" in state ? [state.attempting, ...state.pending] : state.pending;
}

function whyNotSent(state: State): WorkoutDelivery {
  if (state.kind !== "retry-ready") return "not-tried";
  if (state.notice.kind === "rejected") return "refused";
  const note = state.card?.note;
  return note === "not-connected" || note === "unreachable" ? note : "not-tried";
}

function cardWorkouts(state: State): CardWorkout[] {
  const isCanceled = state.kind === "canceled";
  const unknown = isCanceled ? state.unknown : "attempting" in state ? state.attempting : undefined;
  const rest = isCanceled ? (state.pending ?? []) : "context" in state ? state.pending : [];
  return [
    ...state.finished.map(({ change, isTwice }) => ({
      change,
      delivery: "sent" as const,
      isTwice,
    })),
    ...(unknown === undefined ? [] : [{ change: unknown, delivery: "unknown" as const }]),
    ...rest.map((change, index) => ({
      change,
      delivery: index === 0 ? whyNotSent(state) : ("not-tried" as const),
    })),
  ];
}

const attemptKey = (request: { readonly turnId: string; readonly attemptId?: string }) =>
  `${request.turnId} ${request.attemptId ?? ""}`;

const isDecided = (state: State): state is DecidedSet["state"] =>
  state.kind === "completed" || state.kind === "canceled";

export async function openDesktopWorkoutSet(
  input: DesktopWorkoutSetInput,
): Promise<DesktopWorkoutSet> {
  const store = await openDesktopStore(input.dataDir);
  const seen: { account?: string; answered: boolean } = { answered: false };
  let busy: "sending" | "dismissing" | undefined;
  let waiting: string | undefined;
  let decisions: Promise<unknown> = Promise.resolve();
  let saves: Promise<unknown> = Promise.resolve();

  const current = () => store.records.get(DESKTOP_CHAT_ID);
  const today = () => todayInTZ(input.timezone(), new Date(input.now()));

  function serial<T>(action: () => Promise<T>): Promise<T> {
    const next = decisions.then(action);
    decisions = next.catch((error: unknown) => error);
    return next;
  }

  function update(change: (record: Record) => RecordInput): Promise<void> {
    const next = saves.then(async () => {
      const record = current();
      if (record === undefined) throw new Error("No workout set is open.");
      await store.save(change(record));
      input.changed();
    });
    saves = next.catch((error: unknown) => error);
    return next;
  }
  const saveState = (state: StateInput) => update((record) => ({ ...record, state }));

  async function connect(record: Record | undefined): Promise<Link> {
    const client = input.client();
    if (client === null) return { kind: "not-connected" };
    const before = { ...seen };
    try {
      seen.account = await accountIdentity(client);
      seen.answered = true;
    } catch {
      seen.answered = false;
      return { kind: "unreachable" };
    } finally {
      if (before.account !== seen.account || before.answered !== seen.answered) input.changed();
    }
    const { account } = seen;
    return record?.account !== undefined && record.account !== account
      ? { kind: "other-account" }
      : { kind: "open", client, account };
  }

  const hasPassedDay = (state: State) =>
    openChanges(state).some((change) => dayOf(change) < today());

  function expiry({ account, state }: Pick<Record, "account" | "state">): Expiry | undefined {
    if (account !== undefined && seen.account !== undefined && account !== seen.account)
      return "account-changed";
    if (state.kind === "blocked" && state.notice.kind === "blocked")
      return BLOCKED[state.notice.reason];
    return hasPassedDay(state) ? "day-passed" : undefined;
  }

  function readyNote(note: CardNote | undefined): CardNote | { readonly note: "none" } {
    if (note === undefined) return { note: "none" };
    if (note.note === "not-connected" && input.client() !== null) return { note: "none" };
    return note.note === "unreachable" && seen.answered ? { note: "none" } : note;
  }

  const waitKey = ({ setId, revision, state }: Record) =>
    [setId, revision, "attemptId" in state ? state.attemptId : ""].join(" ");
  const isWaiting = (record = current()) => record !== undefined && waitKey(record) === waiting;

  function viewState(record: Record): OpenWorkoutCard["state"] | null {
    const { state } = record;
    if (state.kind === "staged" || state.kind === "incomplete") return { kind: "updating" };
    if (isDecided(state) || state.kind === "abandoned") return null;
    const done = state.finished.length;
    if (busy === "sending") return { kind: "sending", done };
    const isDismissing = busy === "dismissing";
    const cause = expiry(record);
    if (cause !== undefined && !isDismissing) return { kind: "expired", cause };
    const checking = isDismissing ? "dismiss" : isWaiting(record) ? "check-again" : null;
    if (state.kind === "uncertain" || checking !== null) {
      const isRecovered = state.notice.kind === "recoveredUncertain";
      return { kind: "unsure", cause: isRecovered ? "app-closed" : "answer-lost", checking };
    }
    if (state.kind === "review-ready") return { kind: "ready", ...readyNote(state.card) };
    const stopped = state.kind !== "retry-ready" || state.notice.kind === "recoveredStopped";
    return stopped ? { kind: "unsure", cause: "app-closed", checking } : { kind: "partial", done };
  }

  function read(): OpenWorkoutCard | null {
    const record = current();
    const state = record === undefined ? null : viewState(record);
    if (record === undefined || state === null) return null;
    const { setId, state: saved } = record;
    if (saved.kind !== "staged" && saved.kind !== "incomplete")
      return { setId, revision: record.revision, changes: cardWorkouts(saved), state };
    if (saved.prior === undefined) return null;
    const { revision, state: prior } = saved.prior;
    return { setId, revision, changes: cardWorkouts(prior), state };
  }

  async function recover(): Promise<void> {
    const record = current();
    if (record === undefined) return;
    const { state } = record;
    if (state.kind === "staged" || state.kind === "incomplete")
      await update((latest) => rollback(latest, state));
    else if (state.kind === "executing")
      await saveState({
        ...state,
        kind: "uncertain",
        notice: { kind: "recoveredUncertain" },
        unansweredAtMs: input.now(),
      });
    else if (state.kind === "preflighting")
      await saveState({
        ...state,
        kind: "retry-ready",
        notice: { kind: "recoveredStopped" },
      });
  }

  async function complete(finished: Payload["finished"]): Promise<void> {
    await saveState({ kind: "completed", finished });
    input.record({
      name: "workout_review_sent",
      properties: { workout_count: finished.length },
    });
  }

  async function fail(
    kind: "partial" | "uncertain" | "blocked",
    state: Extract<StateInput, { kind: "retry-ready" | "uncertain" | "blocked" }>,
  ): Promise<void> {
    await saveState(state);
    input.record({ name: "workout_review_failed", properties: { kind } });
  }

  async function giveBack(payload: Payload, reason: Exclude<Link["kind"], "open">): Promise<void> {
    const ready = {
      ...payload,
      notice: { kind: "none" } as const,
      ...(reason === "other-account" ? {} : { card: { note: reason } }),
    };
    if (payload.finished.length > 0) return fail("partial", { kind: "retry-ready", ...ready });
    await saveState({ kind: "review-ready", ...ready });
  }

  async function reviewAgain(payload: Payload, card: CardNote): Promise<void> {
    await update((record) => ({
      ...record,
      revision: record.revision + 1,
      state: {
        kind: "review-ready",
        ...payload,
        notice: { kind: "none" },
        card,
      },
    }));
  }

  async function newOnDays(client: CalendarClient, payload: Payload) {
    const { pending, finished, context, daysRead = [] } = payload;
    const known = new Set([
      ...[...context, ...finished].map(({ eventId }) => eventId),
      ...pending.map((change) => (change.kind === "add" ? null : change.reviewed.eventId)),
    ]);
    const record = current();
    const late = unansweredOn(record, pending).filter(({ shownIn }) => shownIn !== record?.setId);
    const lateIds = new Set(late.flatMap(({ externalId }) => externalId ?? []));
    const compared = pending.map(dayOf).filter((day) => daysRead.includes(day));
    const days = [...new Set([...compared, ...late.flatMap((write) => write.days)])];
    const read = async (day: string) =>
      (await readDay(client, day)).filter(
        ({ id, category, externalId }) =>
          category === "WORKOUT" &&
          (lateIds.has(externalId ?? "") || (compared.includes(day) && !known.has(id))),
      );
    const found = (await Promise.all(days.map(read))).flat();
    const shown = new Set(found.flatMap(({ externalId }) => externalId ?? []));
    return { added: found.map(snapshot), shown: [...lateIds].filter((id) => shown.has(id)) };
  }

  async function markShown(externalIds: readonly string[]): Promise<void> {
    if (externalIds.length === 0) return;
    await update((record) => ({
      ...record,
      unanswered: record.unanswered?.map((write) =>
        externalIds.includes(write.externalId ?? "") ? { ...write, shownIn: record.setId } : write,
      ),
    }));
  }

  async function reviewed(client: CalendarClient, payload: Payload): Promise<Payload | null> {
    const pending: Change[] = [];
    const finished = [...payload.finished];
    let changed = false;
    for (const change of payload.pending) {
      if (change.kind === "add") {
        pending.push(change);
        continue;
      }
      const { eventId } = change.reviewed;
      const event = await findEvent(client, eventId);
      if (event === undefined && change.kind === "delete") {
        finished.push({ kind: "observed-desired-state", change, eventId });
        continue;
      }
      if (event === undefined)
        throw new WorkoutChangeError("cannotVerify", "The workout is not in the calendar.");
      eligible(event, today());
      const now = snapshot(event);
      changed ||= !sameSnapshot(change.reviewed, now);
      pending.push(
        change.kind === "edit"
          ? { ...change, reviewed: now, desired: desired(change, now) }
          : { ...change, reviewed: now },
      );
    }
    const next = { ...payload, pending, finished };
    if (changed) {
      await reviewAgain(next, { note: "changed" });
      return null;
    }
    const { added, shown } = await newOnDays(client, next);
    if (added.length === 0) return next;
    await reviewAgain(
      { ...next, context: [...next.context, ...added] },
      {
        note: "day-changed",
        newOnDay: added.map(({ date, name, durationSeconds }) => ({
          date,
          name: name || "–",
          durationSeconds,
        })),
      },
    );
    await markShown(shown);
    return null;
  }

  async function writeNext(payload: Payload): Promise<Payload | null> {
    const [change, ...pending] = payload.pending;
    if (change === undefined) return null;
    const link = await connect(current());
    if (link.kind !== "open") {
      await giveBack(payload, link.kind);
      return null;
    }
    const attempt = { ...payload, pending, attempting: change, attemptId: randomUUID() };
    await saveState({ kind: "executing", ...attempt });
    const result = await write(link.client, change);
    if (result.kind === "uncertain") {
      const notice: Notice = { kind: "uncertain", change };
      await fail("uncertain", {
        kind: "uncertain",
        ...attempt,
        notice,
        unansweredAtMs: input.now(),
      });
      return null;
    }
    if (result.kind === "rejected") {
      const notice: Notice = { kind: "rejected", change };
      await fail("partial", {
        kind: "retry-ready",
        ...payload,
        notice,
      });
      return null;
    }
    const { eventId } = result;
    return {
      ...payload,
      pending,
      finished: [...payload.finished, { kind: "confirmed-write", change, eventId }],
    };
  }

  async function sendAll(asReviewed: Payload): Promise<void> {
    const link = await connect(current());
    if (link.kind !== "open") return giveBack(asReviewed, link.kind);
    await update((latest) => ({ ...latest, account: link.account }));
    let payload: Payload | null;
    try {
      payload = await reviewed(link.client, asReviewed);
    } catch (error) {
      if (!(error instanceof WorkoutChangeError)) return giveBack(asReviewed, "unreachable");
      return fail("blocked", {
        kind: "blocked",
        ...asReviewed,
        notice: { kind: "blocked", reason: error.reason },
      });
    }
    while (payload !== null) {
      if (payload.pending.length === 0) return complete(payload.finished);
      await saveState({ kind: "preflighting", ...payload });
      payload = await writeNext(payload);
    }
  }

  const refused = (reason: "gone" | "changed"): PressResult => ({ status: "refused", reason });

  async function lateWriteMs(state: Unsure): Promise<number> {
    const now = input.now();
    const unansweredAtMs = waitStart(state.unansweredAtMs, now);
    if (unansweredAtMs !== state.unansweredAtMs) await saveState({ ...state, unansweredAtMs });
    return waitLeft(unansweredAtMs, now);
  }

  async function closedCardsWaitMs(pending: readonly Change[]): Promise<number> {
    const now = input.now();
    if (unansweredOn(current(), pending).some(({ atMs }) => atMs > now))
      await update((record) => ({
        ...record,
        unanswered: record.unanswered?.map((write) => ({
          ...write,
          atMs: waitStart(write.atMs, now),
        })),
      }));
    const left = unansweredOn(current(), pending).map(({ atMs }) => waitLeft(atMs, now));
    return Math.max(0, ...left);
  }

  async function lookForLost(): Promise<Looked | null> {
    const record = current();
    if (record?.state.kind !== "uncertain") return null;
    const { attempting: change, pending, finished, context, daysRead } = record.state;
    const rest = { context, daysRead, notice: { kind: "none" } as const };
    const waitMs = await lateWriteMs(record.state);
    const link = await connect(record);
    const found = link.kind === "open" ? await lookForWrite(link.client, change) : null;
    if (found?.kind === "found") {
      const { eventId, isTwice } = found;
      const kind = "observed-desired-state" as const;
      const receipt = { kind, change, eventId, isTwice: isTwice || undefined };
      return { kind: "settled", payload: { ...rest, pending, finished: [...finished, receipt] } };
    }
    if (found?.kind !== "missing") return { kind: "unknown" };
    if (waitMs > 0) return { kind: "unknown", waitMs };
    return { kind: "settled", payload: { ...rest, pending: [change, ...pending], finished } };
  }

  async function settleLost(): Promise<Looked | null> {
    const looked = await lookForLost();
    if (looked?.kind !== "settled") return looked;
    const { payload } = looked;
    if (payload.pending.length === 0) await complete(payload.finished);
    else
      await saveState({
        kind: "retry-ready",
        ...payload,
        notice: { kind: "recoveredObserved" },
      });
    return looked;
  }

  function lookAgain(inMs: number): LookAgain | undefined {
    const record = current();
    if (record === undefined) return undefined;
    const key = waitKey(record);
    waiting = key;
    return {
      inMs,
      start: () =>
        serial(async () => {
          const shown = read()?.state.kind;
          if (waiting !== key || !isWaiting() || shown === undefined) return refused("gone");
          waiting = undefined;
          input.changed();
          return shown === "expired" ? refused("changed") : start("sending", lookAndSend);
        }),
    };
  }

  async function lookAndSend(): Promise<LookAgain | undefined> {
    const looked = await settleLost();
    if (looked?.kind === "unknown")
      return looked.waitMs === undefined ? undefined : lookAgain(looked.waitMs);
    const state = current()?.state;
    if (state === undefined || !("context" in state)) return undefined;
    const { pending, finished, context, daysRead } = state;
    const waitMs = await closedCardsWaitMs(pending);
    if (waitMs > 0) return lookAgain(waitMs);
    const payload: Payload = { pending, finished, context, daysRead, notice: { kind: "none" } };
    await saveState({ kind: "preflighting", ...payload });
    await sendAll(payload);
    return undefined;
  }

  function start(
    doing: "sending" | "dismissing",
    work: () => Promise<LookAgain | undefined | void>,
  ): PressResult {
    busy = doing;
    input.changed();
    return {
      status: "accepted",
      run: async () => {
        try {
          return (await work()) ?? undefined;
        } catch (error) {
          await recover();
          throw error;
        } finally {
          busy = undefined;
          input.changed();
        }
      },
    };
  }

  async function close(): Promise<void> {
    const state = current()?.state;
    if (state === undefined || !("context" in state)) return;
    const { finished, pending } = state;
    const unknown = "attempting" in state ? { unknown: state.attempting } : {};
    await update((record) => ({
      ...record,
      unanswered: unansweredAfterClose(record, input.now(), today()),
      state: { kind: "canceled", finished, ...unknown, pending },
    }));
    input.record({ name: "workout_review_canceled" });
  }

  function whyWaiting(): string | undefined {
    if (busy !== undefined) return STILL_SENDING;
    const shown = read()?.state;
    const state = current()?.state;
    if (state === undefined || shown === undefined) return undefined;
    if (state.finished.length > 0 || state.kind === "uncertain") return CLOSE_FIRST;
    if (shown.kind === "ready" || shown.kind === "updating") return undefined;
    const isOver =
      shown.kind === "expired" && (shown.cause === "past" || shown.cause === "account-changed");
    return isOver || hasPassedDay(state) ? NEW_SET_CLOSES : CLOSE_FIRST;
  }

  async function makeRoom(preparation: Preparation): Promise<string | undefined> {
    if (busy === undefined && read() !== null) await connect(current());
    const reason = whyWaiting();
    if (reason !== NEW_SET_CLOSES || preparation.kind !== "complete") return reason;
    await close();
    return undefined;
  }

  await recover();
  let looksForLost = current()?.state.kind === "uncertain";

  return {
    read,
    preparation: {
      ...createPreparation({
        records: store.records,
        save: async (record, state) => {
          await saves;
          const next = { ...record, state };
          await store.save(next);
          input.changed();
          return next;
        },
        serial,
        today,
        turnKey: attemptKey,
        beforeRead: async () => whyWaiting(),
        beforePrepare: async ({ turnId, attemptId, preparation }) => {
          const key = attemptKey({ turnId, attemptId });
          const before = current();
          if (
            (before?.state.kind === "staged" || before?.state.kind === "incomplete") &&
            before.state.turnId !== key &&
            !before.settledTurns.includes(key)
          )
            await recover();
          const record = current();
          if (record === undefined) return undefined;
          const { state, card } = record;
          if (card?.committedTurnId === turnId)
            return { kind: "prepared", changeCount: cardWorkouts(state).length, alreadyMade: true };
          const reason = await makeRoom(preparation);
          return reason === undefined ? undefined : { kind: "refused", message: reason };
        },
        connect: async (previous) => {
          const open = read() === null ? undefined : previous;
          const link = await connect(open);
          if (link.kind === "other-account")
            throw new WorkoutChangeError("accountChanged", CLOSE_FIRST);
          return link.kind === "open" ? link : { client: null };
        },
        contextFor: async (changes, client) => {
          const nothing = { context: [], daysRead: [] };
          if (client === null) return nothing;
          return contextFor(client, changes).then(
            (context) => ({ context, daysRead: [...new Set(changes.map(dayOf))] }),
            () => nothing,
          );
        },
        committed: (record, state, turnId) => {
          if (record.card === undefined)
            input.record({
              name: "workout_review_shown",
              properties: { workout_count: state.pending.length },
            });
          return {
            account: record.account ?? state.account,
            card: { turnId, ...record.card, committedTurnId: turnId },
          };
        },
      }),
      namesAttempts: true,
    },

    press: ({ setId, revision, press }) =>
      serial(async () => {
        const shown = read();
        if (shown?.setId !== setId || shown.state.kind === "sending" || busy !== undefined)
          return refused("gone");
        if (shown.state.kind === "updating" || shown.revision !== revision)
          return refused("changed");
        if (!FITTING[shown.state.kind].includes(press))
          return refused(shown.state.kind === "expired" ? "changed" : "gone");
        if (press === "check-again" && isWaiting()) return refused("gone");
        waiting = undefined;
        await recover();
        const state = current()?.state;
        if (state === undefined || !("context" in state)) return refused("gone");
        if (press !== "cancel" && press !== "dismiss") return start("sending", lookAndSend);
        if (state.kind === "uncertain") return start("dismissing", () => settleLost().then(close));
        await close();
        return { status: "accepted", run: async () => undefined };
      }),

    async checkAccount() {
      const link = await connect(current());
      if (link.kind !== "open" || !looksForLost) return;
      looksForLost = false;
      await serial(async () => {
        if (busy === undefined) await settleLost();
      });
    },

    unposted() {
      const record = current();
      if (record === undefined) return [];
      const { setId, card, state, unposted = [] } = record;
      const result = isDecided(state);
      const isPosted = card?.postedAtMs !== undefined && (!result || card.resultPosted === true);
      const newest =
        card === undefined || isPosted || state.kind === "abandoned" || state.kind === "incomplete"
          ? []
          : [{ setId, card, state }];
      return [...unposted, ...newest].map((set) => ({
        setId: set.setId,
        turnId: set.card.turnId,
        changes: cardWorkouts(set.state),
        posted: set.card.postedAtMs !== undefined,
        result: isDecided(set.state)
          ? set.state.kind === "completed"
            ? "sent"
            : "canceled"
          : null,
      }));
    },

    posted: (setId, postedAtMs, result) =>
      serial(async () => {
        await update((record) => {
          const unposted = record.unposted?.filter((set) => set.setId !== setId);
          if (record.setId !== setId || record.card === undefined) return { ...record, unposted };
          const card = { ...record.card, postedAtMs };
          return {
            ...record,
            card: result === null ? card : { ...card, resultPosted: true as const },
          };
        });
      }),

    async closePostedBefore(beforeMs) {
      const inRange = () => {
        const postedAtMs = current()?.card?.postedAtMs;
        return postedAtMs !== undefined && postedAtMs < beforeMs;
      };
      return serial(async () => {
        if (!inRange()) return "closed";
        if (busy) return "sending";
        await update((record) => {
          const { state, card } = record;
          if (card === undefined || state.kind === "abandoned") return record;
          return {
            ...record,
            card: { ...card, resultPosted: true },
            unanswered: unansweredAfterClose(record, input.now(), today()),
            state: { kind: "abandoned", finished: state.finished, delivery: null },
          };
        });
        return "closed";
      });
    },
  };
}

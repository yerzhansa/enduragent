import { randomUUID } from "node:crypto";
import type { UsageEvent, WorkoutCardView } from "@enduragent/coach-contract";
import type { WorkoutPreparationPort } from "@enduragent/engine";
import { todayInTZ } from "@enduragent/engine/sport";
import {
  accountIdentity,
  desired,
  eligible,
  findEvent,
  isWriteOf,
  lookForWrite,
  readDay,
  sameSnapshot,
  snapshot,
  write,
  type CalendarClient,
} from "./calendar.js";
import { WorkoutChangeError } from "./error.js";
import { rollback } from "./execute.js";
import type { CardNote, Change, DecidedSet, Notice, Payload, Record } from "./record.js";
import { contextFor, createPreparation, dayOf } from "./service.js";
import { DESKTOP_CHAT_ID, openDesktopStore } from "./store.js";

export type WorkoutPress = "send" | "retry-remaining" | "check-again" | "cancel" | "dismiss";

export interface CardWorkout {
  readonly change: Change;
  readonly sent: boolean;
}

export interface OpenWorkoutCard {
  readonly setId: string;
  readonly revision: number;
  readonly changes: readonly CardWorkout[];
  readonly state: WorkoutCardView["state"];
}

/** What the conversation does not show yet: the card itself, its result, or both. */
export interface UnpostedCard {
  readonly setId: string;
  readonly turnId: string;
  readonly changes: readonly CardWorkout[];
  readonly posted: boolean;
  readonly result: "sent" | "canceled" | null;
}

export type PressResult =
  | { readonly status: "refused"; readonly reason: "gone" | "changed" }
  | { readonly status: "accepted"; readonly run: () => Promise<void> };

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
type Expiry = Extract<WorkoutCardView["state"], { kind: "expired" }>["cause"];

const FITTING: { readonly [kind in "ready" | "partial" | "unsure" | "expired"]: WorkoutPress[] } = {
  ready: ["send", "cancel"],
  partial: ["retry-remaining", "dismiss"],
  unsure: ["check-again", "dismiss"],
  expired: ["dismiss"],
};
const CLOSE_FIRST =
  "The athlete must close the waiting workout card with its own button before you can prepare this.";

function openChanges(state: State): readonly Change[] {
  if (!("context" in state)) return [];
  return "attempting" in state ? [state.attempting, ...state.pending] : state.pending;
}

function cardWorkouts(state: State): CardWorkout[] {
  const rest = state.kind === "canceled" ? (state.pending ?? []) : openChanges(state);
  return [
    ...state.finished.map(({ change }) => ({ change, sent: true })),
    ...rest.map((change) => ({ change, sent: false })),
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
  let busy = false;
  let decisions: Promise<unknown> = Promise.resolve();
  let saves: Promise<unknown> = Promise.resolve();

  const current = () => store.records.get(DESKTOP_CHAT_ID);
  const today = () => todayInTZ(input.timezone(), new Date(input.now()));

  function serial<T>(action: () => Promise<T>): Promise<T> {
    const next = decisions.then(action);
    decisions = next.catch(() => undefined);
    return next;
  }

  /** A send runs beside the decisions, so each save starts from the newest record. */
  function update(change: (record: Record) => Record): Promise<Record> {
    const next = saves.then(async () => {
      const record = current();
      if (record === undefined) throw new Error("No workout set is open.");
      const saved = change(record);
      await store.save(saved);
      input.changed();
      return saved;
    });
    saves = next.catch(() => undefined);
    return next;
  }
  const saveState = (state: State) => update((record) => ({ ...record, state }));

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

  function expiry({ account, state }: Pick<Record, "account" | "state">): Expiry | undefined {
    if (account !== undefined && seen.account !== undefined && account !== seen.account)
      return "account-changed";
    if (state.kind === "blocked")
      return state.notice.kind === "blocked" && state.notice.reason === "pastProtected"
        ? "past"
        : "not-ours";
    return openChanges(state).some((change) => dayOf(change) < today()) ? "day-passed" : undefined;
  }

  function readyNote(note: CardNote | undefined): CardNote | { readonly note: "none" } {
    if (note === undefined) return { note: "none" };
    if (note.note === "not-connected" && input.client() !== null) return { note: "none" };
    return note.note === "unreachable" && seen.answered ? { note: "none" } : note;
  }

  function viewState(record: Record): OpenWorkoutCard["state"] | null {
    const { state } = record;
    if (state.kind === "staged" || state.kind === "incomplete") return { kind: "updating" };
    if (isDecided(state) || state.kind === "abandoned") return null;
    const done = state.finished.length;
    if (busy) return { kind: "sending", done };
    const cause = expiry(record);
    if (cause !== undefined) return { kind: "expired", cause };
    if (state.kind === "uncertain")
      return {
        kind: "unsure",
        cause: state.notice.kind === "recoveredUncertain" ? "app-closed" : "answer-lost",
      };
    if (state.kind === "review-ready") return { kind: "ready", ...readyNote(state.card) };
    const stopped = state.kind !== "retry-ready" || state.notice.kind === "recoveredStopped";
    return stopped ? { kind: "unsure", cause: "app-closed" } : { kind: "partial", done };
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
        delivery: null,
        tokenDigest: null,
      });
    else if (state.kind === "preflighting")
      await saveState({
        ...state,
        kind: "retry-ready",
        notice: { kind: "recoveredStopped" },
        delivery: randomUUID(),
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
    state: Extract<State, { kind: "retry-ready" | "uncertain" | "blocked" }>,
  ): Promise<void> {
    await saveState(state);
    input.record({ name: "workout_review_failed", properties: { kind } });
  }

  /** Nothing of this payload was written, so the athlete can press again. */
  async function giveBack(
    payload: Payload,
    reason: Exclude<Link["kind"], "open"> | "expired",
  ): Promise<void> {
    const ready = { ...payload, notice: { kind: "none" } as const, delivery: randomUUID() };
    if (payload.finished.length > 0) return fail("partial", { kind: "retry-ready", ...ready });
    const noted = reason === "not-connected" || reason === "unreachable";
    await saveState({
      kind: "review-ready",
      ...ready,
      ...(noted ? { card: { note: reason } } : {}),
    });
  }

  async function reviewAgain(payload: Payload, card: CardNote): Promise<void> {
    await update((record) => ({
      ...record,
      revision: record.revision + 1,
      state: {
        kind: "review-ready",
        ...payload,
        notice: { kind: "none" },
        delivery: randomUUID(),
        card,
      },
    }));
  }

  async function newOnDays(client: CalendarClient, { pending, finished, ...before }: Payload) {
    const ours = [...pending, ...finished.map(({ change }) => change)];
    const known = new Set([
      ...before.context.map(({ eventId }) => eventId),
      ...finished.map(({ eventId }) => eventId),
      ...ours.map((change) => (change.kind === "add" ? null : change.reviewed.eventId)),
    ]);
    const days = new Set(pending.map(dayOf).filter((day) => before.daysRead?.includes(day)));
    const found = (await Promise.all([...days].map((day) => readDay(client, day)))).flat();
    return found
      .filter(
        (event) =>
          event.category === "WORKOUT" &&
          !known.has(event.id) &&
          !ours.some((change) => isWriteOf(change, event)),
      )
      .map(snapshot);
  }

  /** Reads the calendar again. Returns what can be written, or `null` when the athlete must look. */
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
    const added = await newOnDays(client, next);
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
    return null;
  }

  /** Writes the first workout. Returns the rest, or `null` when the send ended here. */
  async function writeNext(payload: Payload, wasUnsure = false): Promise<Payload | null> {
    const [change, ...pending] = payload.pending;
    if (change === undefined) return null;
    const link = await connect(current());
    if (link.kind !== "open") {
      if (!wasUnsure) await giveBack(payload, link.kind);
      return null;
    }
    const attempt = { ...payload, pending, attempting: change, attemptId: randomUUID() };
    await saveState({ kind: "executing", ...attempt });
    const result = await write(link.client, change, { fixedUid: true });
    if (result.kind === "uncertain" || (result.kind === "rejected" && wasUnsure)) {
      const notice: Notice = { kind: "uncertain", change };
      await fail("uncertain", {
        kind: "uncertain",
        ...attempt,
        notice,
        delivery: null,
        tokenDigest: null,
      });
      return null;
    }
    if (result.kind === "rejected") {
      const notice: Notice = { kind: "rejected", change };
      await fail("partial", {
        kind: "retry-ready",
        ...payload,
        notice,
        delivery: randomUUID(),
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
    const record = current();
    const link = await connect(record);
    if (link.kind !== "open") return giveBack(asReviewed, link.kind);
    if (record !== undefined && expiry(record) !== undefined)
      return giveBack(asReviewed, "expired");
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
        delivery: null,
        tokenDigest: null,
      });
    }
    while (payload !== null) {
      if (payload.pending.length === 0) return complete(payload.finished);
      await saveState({ kind: "preflighting", ...payload });
      payload = await writeNext(payload);
    }
  }

  async function look(mayWrite: boolean): Promise<void> {
    const record = current();
    if (record?.state.kind !== "uncertain") return;
    const { attempting: change, pending, finished, context, daysRead } = record.state;
    const rest = { pending, context, daysRead, notice: { kind: "none" } as const };
    const link = await connect(record);
    if (link.kind !== "open") return;
    const found = await lookForWrite(link.client, change).catch(() => null);
    let payload: Payload | null = null;
    if (found?.kind === "found") {
      const { eventId } = found;
      const receipt = { kind: "observed-desired-state" as const, change, eventId };
      payload = { ...rest, finished: [...finished, receipt] };
    } else if (found?.kind === "missing" && mayWrite) {
      payload = await writeNext({ ...rest, pending: [change, ...pending], finished }, true);
    }
    if (payload === null) return;
    if (payload.pending.length === 0) return complete(payload.finished);
    if (!mayWrite)
      return saveState({
        kind: "retry-ready",
        ...payload,
        notice: { kind: "recoveredObserved" },
        delivery: randomUUID(),
      }).then(() => undefined);
    await saveState({ kind: "preflighting", ...payload });
    return sendAll(payload);
  }

  function start(work: () => Promise<void>): PressResult {
    busy = true;
    input.changed();
    return {
      status: "accepted",
      run: async () => {
        try {
          await work();
        } catch (error) {
          await recover().catch(() => undefined);
          throw error;
        } finally {
          busy = false;
          input.changed();
        }
      },
    };
  }

  async function close(state: State): Promise<PressResult> {
    const { finished } = state;
    await saveState({ kind: "canceled", finished, pending: [...openChanges(state)] });
    input.record({ name: "workout_review_canceled" });
    return { status: "accepted", run: async () => undefined };
  }

  const refused = (reason: "gone" | "changed"): PressResult => ({ status: "refused", reason });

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
        beforeRead: async (record) =>
          record !== undefined && (busy || expiry(record) !== undefined) ? CLOSE_FIRST : undefined,
        beforePrepare: async ({ turnId, attemptId }) => {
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
          const shown = read()?.state.kind;
          return shown === undefined || shown === "ready" || shown === "updating"
            ? undefined
            : { kind: "refused", message: CLOSE_FIRST };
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
        if (busy || current()?.setId !== setId) return refused("gone");
        const shown = read();
        if (shown === null) return refused("gone");
        if (shown.state.kind === "updating" || shown.revision !== revision)
          return refused("changed");
        if (shown.state.kind === "sending") return refused("gone");
        if (!FITTING[shown.state.kind].includes(press))
          return refused(shown.state.kind === "expired" ? "changed" : "gone");
        await recover();
        const state = current()?.state;
        if (state === undefined || !("context" in state)) return refused("gone");
        if (press === "cancel" || press === "dismiss") return close(state);
        if (state.kind === "uncertain") return start(() => look(true));
        const { pending, finished, context, daysRead } = state;
        const payload: Payload = {
          pending,
          finished,
          context,
          daysRead,
          notice: { kind: "none" },
        };
        await saveState({ kind: "preflighting", ...payload });
        return start(() => sendAll(payload));
      }),

    async checkAccount() {
      const link = await connect(current());
      if (link.kind !== "open" || !looksForLost) return;
      looksForLost = false;
      await serial(async () => {
        if (!busy) await look(false);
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
      if (busy && inRange()) return "sending";
      return serial(async () => {
        if (!inRange()) return "closed";
        if (busy) return "sending";
        await update((record) => {
          const { state, card } = record;
          if (card === undefined || state.kind === "abandoned") return record;
          return {
            ...record,
            card: { ...card, resultPosted: true },
            state: { kind: "abandoned", finished: state.finished, delivery: null },
          };
        });
        return "closed";
      });
    },
  };
}

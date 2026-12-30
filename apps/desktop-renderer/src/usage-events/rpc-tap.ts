import {
  LifeHappenedRuleSchema,
  LifeHappenedTapSchema,
  lifeHappenedOption,
  lifeHappenedRule,
} from "@enduragent/coach-contract";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "../coach-client";
import type { CoachCallObserver } from "./taps/types";
import type { RendererUsageEvent, UsageEventRecorder } from "./types";

const MAX_WORKOUT_COUNT = 1000;
const PLAN_CREATION_STEPS = ["goal", "week", "limits", "draft"] as const;

type Fields = Readonly<Record<string, unknown>>;

function fields(value: unknown): Fields | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Fields)
    : undefined;
}

const KEEP_IT_EASY: Readonly<Record<string, "started" | "ended-early">> = {
  "no-hard-training": "started",
  "end-no-hard-training": "ended-early",
};

type DecidedKind = NonNullable<
  Extract<RendererUsageEvent, { readonly name: "change_set_decided" }>["properties"]["kind"]
>;

const WHOLE_PLAN_INTENTS: ReadonlySet<unknown> = new Set(["ftp", "supporting-event", "inverse"]);
const KEPT_EDITS: Readonly<Record<string, "yes" | "no">> = {
  "keep-edits": "yes",
  "replace-edits": "no",
};

function changeKind(diff: readonly unknown[], intent: Fields | undefined): DecidedKind {
  if (intent?.kind === "choose-workout") return "today-choice";
  const row = diff.length === 1 ? fields(diff[0]) : undefined;
  const before = fields(row?.before);
  const after = fields(row?.after);
  const oneWorkout =
    row?.keptEdit === undefined &&
    !WHOLE_PLAN_INTENTS.has(intent?.kind) &&
    before !== undefined &&
    after !== undefined &&
    typeof before.date === "string" &&
    before.kind !== "event" &&
    before.date === after.date &&
    before.kind === after.kind &&
    before.name === after.name;
  return oneWorkout ? "one-workout" : "plan";
}

function keptEdits(request: Fields | undefined): "yes" | "no" | undefined {
  if (!Array.isArray(request?.shown) || request.shown.length === 0) return undefined;
  return typeof request.choice === "string" ? KEPT_EDITS[request.choice] : undefined;
}

function workoutCount(change: unknown): readonly [string, number, Fields | undefined] | undefined {
  const record = fields(change);
  const changeId = record?.changeId;
  const diff = record?.diff;
  if (typeof changeId !== "string" || !Array.isArray(diff)) return undefined;
  return [changeId, Math.min(diff.length, MAX_WORKOUT_COUNT), fields(record?.intent)];
}

function lifeHappened(rule: unknown): RendererUsageEvent | undefined {
  const parsed = LifeHappenedRuleSchema.safeParse(rule);
  if (!parsed.success) return undefined;
  const option = lifeHappenedOption(parsed.data);
  return option === null
    ? { name: "life_happened_undone" }
    : { name: "life_happened_applied", properties: { option } };
}

function tapRule(option: unknown): unknown {
  const tap = LifeHappenedTapSchema.safeParse(option);
  return tap.success ? lifeHappenedRule(tap.data) : undefined;
}

export function tapUsageEvents(
  provider: DesktopCoachClientProvider,
  recorder: UsageEventRecorder,
  observers: readonly CoachCallObserver[] = [],
): DesktopCoachClientProvider {
  const wrappers = new WeakMap<DesktopCoachClient, DesktopCoachClient>();
  const originals = new WeakMap<DesktopCoachClient, DesktopCoachClient>();
  const workoutCounts = new Map<string, number>();
  const reachedSteps = new Set<string>();
  const stepShown = new Map<string, (typeof PLAN_CREATION_STEPS)[number]>();
  const weekAcceptedIn = new Set<string>();
  const createdFrom = new Set<unknown>();
  let openedCreationRead = false;
  let listedCreation = false;

  const stepOf = (planCreation: unknown) => {
    const card = fields(planCreation);
    const creationId = card?.creationId;
    const step = PLAN_CREATION_STEPS.find((candidate) => candidate === card?.step);
    return typeof creationId === "string" && step !== undefined ? { creationId, step } : undefined;
  };

  const reached = (planCreation: unknown): void => {
    const current = stepOf(planCreation);
    if (current === undefined) return;
    stepShown.set(current.creationId, current.step);
    const key = `${current.creationId}:${current.step}`;
    if (reachedSteps.has(key)) return;
    reachedSteps.add(key);
    recorder.record({ name: "plan_creation_step_reached", properties: { step: current.step } });
  };

  const alreadyReached = (planCreation: unknown): void => {
    const current = stepOf(planCreation);
    if (current === undefined) return;
    stepShown.set(current.creationId, current.step);
    for (const step of PLAN_CREATION_STEPS.slice(0, PLAN_CREATION_STEPS.indexOf(current.step) + 1))
      reachedSteps.add(`${current.creationId}:${step}`);
  };

  const weekAccepted = (request: Fields | undefined): void => {
    const creationId = request?.creationId;
    if (typeof creationId !== "string" || stepShown.get(creationId) !== "week") return;
    if (weekAcceptedIn.has(creationId)) return;
    const source = fields(fields(request?.value)?.source)?.kind;
    if (
      source !== "history" &&
      source !== "preference" &&
      source !== "preset" &&
      source !== "athlete"
    )
      return;
    weekAcceptedIn.add(creationId);
    recorder.record({ name: "plan_creation_week_accepted", properties: { source } });
  };

  const intents = new Map<string, Fields>();
  const kinds = new Map<string, DecidedKind>();

  const remember = (changes: readonly unknown[]): void => {
    for (const change of changes) {
      const entry = workoutCount(change);
      if (entry === undefined) continue;
      workoutCounts.set(entry[0], entry[1]);
      if (entry[2] !== undefined) intents.set(entry[0], entry[2]);
      kinds.set(entry[0], changeKind(fields(change)?.diff as readonly unknown[], entry[2]));
    }
  };

  const rememberWatchedKinds = (event: unknown): void => {
    const sent = fields(event);
    const change = fields(sent?.change);
    const plan = fields(sent?.state)?.plan ?? fields(change?.state)?.plan ?? change?.plan;
    const pending = fields(plan)?.pending;
    if (!Array.isArray(pending)) return;
    for (const entry of pending) {
      const model = fields(entry);
      if (typeof model?.changeId === "string" && Array.isArray(model.diff))
        kinds.set(model.changeId, changeKind(model.diff, fields(model.intent)));
    }
  };

  const intentKind = (changeId: unknown): unknown =>
    typeof changeId === "string" ? intents.get(changeId)?.kind : undefined;

  const keepItEasy = (changeId: unknown): void => {
    const kind = intentKind(changeId);
    const decision = typeof kind === "string" ? KEEP_IT_EASY[kind] : undefined;
    if (decision !== undefined)
      recorder.record({ name: "keep_it_easy_decided", properties: { decision } });
  };

  const record = (event: RendererUsageEvent | undefined): void => {
    if (event !== undefined) recorder.record(event);
  };

  const decided = (
    changeId: unknown,
    decision: "approved" | "rejected",
    kept?: "yes" | "no",
  ): RendererUsageEvent => {
    const kind = typeof changeId === "string" ? kinds.get(changeId) : undefined;
    return {
      name: "change_set_decided",
      properties: {
        decision,
        workout_count: typeof changeId === "string" ? (workoutCounts.get(changeId) ?? 0) : 0,
        ...(kind === undefined ? {} : { kind }),
        ...(kept === undefined ? {} : { kept_edits: kept }),
      },
    };
  };

  const settled = (
    method: string,
    request: Fields | undefined,
    result: Fields | undefined,
  ): void => {
    switch (method) {
      case "listPlanningRequests":
        if (result === undefined) return;
        if (openedCreationRead) reached(result.planCreation);
        else alreadyReached(result.planCreation);
        openedCreationRead = true;
        return;
      case "plan_creation.start":
        if (result?.outcome === "created") reached(result.planCreation);
        else alreadyReached(result?.planCreation);
        return;
      case "plan_creation.quick_change":
        reached(result?.planCreation);
        return;
      case "plan_creation.set":
        if (result?.status === "set" && request?.key === "week") weekAccepted(request);
        reached(result?.planCreation);
        return;
      case "plan_creation.activate":
        if (result?.status !== "activated") reached(result?.planCreation);
        else if (!createdFrom.has(result.creationId)) {
          createdFrom.add(result.creationId);
          recorder.record({ name: "plan_created" });
        }
        return;
      case "plan.list":
        if (Array.isArray(result?.changes)) remember(result.changes);
        if (result === undefined) return;
        if (listedCreation) reached(result.creation);
        else alreadyReached(result.creation);
        listedCreation = true;
        return;
      case "plan_change.preview":
        if (result?.status === "previewed") remember([result.change]);
        return;
      case "plan_change.apply":
        if (result?.status === "applied") {
          recorder.record(decided(result.changeId, "approved"));
          keepItEasy(result.changeId);
        }
        if (result?.status === "cancelled" && intentKind(result.changeId) !== "life-happened")
          recorder.record(decided(result.changeId, "rejected"));
        return;
      case "plan.calendar":
        if (request?.action === "life-happened") {
          if (result?.status === "life-happened-applied")
            record(lifeHappened(tapRule(request.option)));
          if (result?.status === "life-happened-confirm" && typeof result.changeId === "string")
            intents.set(result.changeId, {
              kind: "life-happened",
              rule: tapRule(request.option),
            });
          return;
        }
        if (request?.action === "approve-change" && result?.status === "change-approved") {
          if (intentKind(request.changeId) === "life-happened") {
            record(lifeHappened(intents.get(String(request.changeId))?.rule));
            return;
          }
          recorder.record(decided(request.changeId, "approved", keptEdits(request)));
          keepItEasy(request.changeId);
        }
        return;
    }
  };

  const observe = (method: string, request: unknown, response: Promise<unknown>): void => {
    void Promise.allSettled([response]).then(([outcome]) => {
      const sent = fields(request);
      if (outcome?.status === "fulfilled") settled(method, sent, fields(outcome.value));
      for (const observer of observers) {
        observer(
          method,
          sent,
          outcome?.status === "fulfilled"
            ? { status: "fulfilled", result: fields(outcome.value) }
            : { status: "rejected" },
        );
      }
    });
  };

  const watched = <Options extends { readonly onEvent?: (event: never) => void }>(
    options: Options,
  ): Options => ({
    ...options,
    onEvent: (event: never) => {
      rememberWatchedKinds(event);
      options.onEvent?.(event);
    },
  });

  const watch = (client: DesktopCoachClient): DesktopCoachClient => {
    const existing = wrappers.get(client);
    if (existing !== undefined) return existing;
    const wrapper: DesktopCoachClient = {
      handshake: client.handshake,
      call(method, request, options) {
        const response =
          options === undefined
            ? client.call(method, request)
            : client.call(method, request, method === "chat.watch" ? watched(options) : options);
        observe(method, request, response);
        return response;
      },
    };
    wrappers.set(client, wrapper);
    originals.set(wrapper, client);
    return wrapper;
  };

  return {
    getClient: () => provider.getClient().then(watch),
    reconnect: (failedClient) =>
      provider
        .reconnect(
          failedClient === undefined ? undefined : (originals.get(failedClient) ?? failedClient),
        )
        .then(watch),
    onConnectionOpen: (listener) => provider.onConnectionOpen(listener),
    close: () => provider.close(),
  };
}

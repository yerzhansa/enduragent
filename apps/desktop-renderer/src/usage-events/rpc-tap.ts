import type { DesktopCoachClient, DesktopCoachClientProvider } from "../coach-client";
import type { RendererUsageEvent, UsageEventRecorder } from "./types";

const MAX_WORKOUT_COUNT = 1000;

type Fields = Readonly<Record<string, unknown>>;

function fields(value: unknown): Fields | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Fields)
    : undefined;
}

const LIFE_HAPPENED_OPTIONS: readonly unknown[] = ["only-45-min", "cant-ride", "tired-or-sick"];
const KEEP_IT_EASY: Readonly<Record<string, "started" | "ended-early">> = {
  "no-hard-training": "started",
  "end-no-hard-training": "ended-early",
};

type LifeHappenedOption = Extract<
  RendererUsageEvent,
  { name: "life_happened_applied" }
>["properties"]["option"];

function isLifeHappenedOption(value: unknown): value is LifeHappenedOption {
  return LIFE_HAPPENED_OPTIONS.includes(value);
}

function workoutCount(change: unknown): readonly [string, number, Fields | undefined] | undefined {
  const record = fields(change);
  const changeId = record?.changeId;
  const diff = record?.diff;
  if (typeof changeId !== "string" || !Array.isArray(diff)) return undefined;
  return [changeId, Math.min(diff.length, MAX_WORKOUT_COUNT), fields(record?.intent)];
}

function tapOfRule(rule: Fields | undefined): unknown {
  switch (rule?.kind) {
    case "date-duration":
      return "only-45-min";
    case "time-off":
      return rule.offersKeepEasy === true ? "tired-or-sick" : "cant-ride";
    case "original":
      return "undo";
    default:
      return undefined;
  }
}

function lifeHappened(option: unknown): RendererUsageEvent | undefined {
  if (option === "undo") return { name: "life_happened_undone" };
  return isLifeHappenedOption(option)
    ? { name: "life_happened_applied", properties: { option } }
    : undefined;
}

export function tapUsageEvents(
  provider: DesktopCoachClientProvider,
  recorder: UsageEventRecorder,
): DesktopCoachClientProvider {
  const wrappers = new WeakMap<DesktopCoachClient, DesktopCoachClient>();
  const originals = new WeakMap<DesktopCoachClient, DesktopCoachClient>();
  const workoutCounts = new Map<string, number>();
  const intents = new Map<string, Fields>();
  const confirmedTaps = new Map<string, unknown>();

  const remember = (changes: readonly unknown[]): void => {
    for (const change of changes) {
      const entry = workoutCount(change);
      if (entry === undefined) continue;
      workoutCounts.set(entry[0], entry[1]);
      if (entry[2] !== undefined) intents.set(entry[0], entry[2]);
    }
  };

  const intentKind = (changeId: unknown): unknown =>
    typeof changeId === "string" ? intents.get(changeId)?.kind : undefined;

  const tapOf = (changeId: string): unknown =>
    confirmedTaps.has(changeId)
      ? confirmedTaps.get(changeId)
      : intentKind(changeId) === "life-happened"
        ? tapOfRule(fields(intents.get(changeId)?.rule))
        : undefined;

  const keepItEasy = (changeId: unknown): void => {
    const kind = intentKind(changeId);
    const decision = typeof kind === "string" ? KEEP_IT_EASY[kind] : undefined;
    if (decision !== undefined)
      recorder.record({ name: "keep_it_easy_decided", properties: { decision } });
  };

  const record = (event: RendererUsageEvent | undefined): void => {
    if (event !== undefined) recorder.record(event);
  };

  const decided = (changeId: unknown, decision: "approved" | "rejected"): RendererUsageEvent => ({
    name: "change_set_decided",
    properties: {
      decision,
      workout_count: typeof changeId === "string" ? (workoutCounts.get(changeId) ?? 0) : 0,
    },
  });

  const settled = (
    method: string,
    request: Fields | undefined,
    result: Fields | undefined,
  ): void => {
    switch (method) {
      case "enqueueChatMessage":
        recorder.record({ name: "message_sent" });
        return;
      case "plan_creation.activate":
        recorder.record({ name: "plan_created" });
        return;
      case "plan.list":
        if (Array.isArray(result?.changes)) remember(result.changes);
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
          if (result?.status === "life-happened-applied") record(lifeHappened(request.option));
          if (result?.status === "life-happened-confirm" && typeof result.changeId === "string") {
            confirmedTaps.set(result.changeId, request.option);
            intents.set(result.changeId, { kind: "life-happened" });
          }
          return;
        }
        if (request?.action === "approve-change" && result?.status === "change-approved") {
          const changeId = typeof request.changeId === "string" ? request.changeId : "";
          const tap = tapOf(changeId);
          if (tap !== undefined) {
            record(lifeHappened(tap));
            return;
          }
          recorder.record(decided(request.changeId, "approved"));
          keepItEasy(request.changeId);
        }
        return;
    }
  };

  const observe = (method: string, request: unknown, response: Promise<unknown>): void => {
    void Promise.allSettled([response]).then(([outcome]) => {
      if (outcome?.status === "fulfilled") settled(method, fields(request), fields(outcome.value));
    });
  };

  const watch = (client: DesktopCoachClient): DesktopCoachClient => {
    const existing = wrappers.get(client);
    if (existing !== undefined) return existing;
    const wrapper: DesktopCoachClient = {
      handshake: client.handshake,
      call(method, request, options) {
        const response =
          options === undefined
            ? client.call(method, request)
            : client.call(method, request, options);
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

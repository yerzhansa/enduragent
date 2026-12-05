import type { DesktopCoachClient, DesktopCoachClientProvider } from "../coach-client";
import type { RendererUsageEvent, UsageEventRecorder } from "./types";

const MAX_WORKOUT_COUNT = 1000;

type Fields = Readonly<Record<string, unknown>>;

function fields(value: unknown): Fields | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Fields)
    : undefined;
}

function workoutCount(change: unknown): readonly [string, number] | undefined {
  const record = fields(change);
  const changeId = record?.changeId;
  const diff = record?.diff;
  if (typeof changeId !== "string" || !Array.isArray(diff)) return undefined;
  return [changeId, Math.min(diff.length, MAX_WORKOUT_COUNT)];
}

export function tapUsageEvents(
  provider: DesktopCoachClientProvider,
  recorder: UsageEventRecorder,
): DesktopCoachClientProvider {
  const wrappers = new WeakMap<DesktopCoachClient, DesktopCoachClient>();
  const originals = new WeakMap<DesktopCoachClient, DesktopCoachClient>();
  const workoutCounts = new Map<string, number>();
  const reachedSteps = new Set<string>();
  let conversationEmpty = false;

  const reached = (planCreation: unknown): void => {
    const card = fields(planCreation);
    const creationId = card?.creationId;
    const step = card?.step;
    if (typeof creationId !== "string") return;
    if (step !== "goal" && step !== "week" && step !== "limits" && step !== "draft") return;
    const key = `${creationId}:${step}`;
    if (reachedSteps.has(key)) return;
    reachedSteps.add(key);
    recorder.record({ name: "plan_creation_step_reached", properties: { step } });
  };

  const weekAccepted = (request: Fields | undefined): void => {
    const source = fields(fields(request?.value)?.source)?.kind;
    if (
      source !== "history" &&
      source !== "preference" &&
      source !== "preset" &&
      source !== "athlete"
    )
      return;
    recorder.record({ name: "plan_creation_week_accepted", properties: { source } });
  };

  const remember = (changes: readonly unknown[]): void => {
    for (const change of changes) {
      const entry = workoutCount(change);
      if (entry !== undefined) workoutCounts.set(entry[0], entry[1]);
    }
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
      case "hasSession":
        if (typeof result?.hasSession === "boolean") conversationEmpty = !result.hasSession;
        return;
      case "resetSession":
        conversationEmpty = true;
        return;
      case "enqueueChatMessage":
        if (conversationEmpty) recorder.record({ name: "conversation_started" });
        conversationEmpty = false;
        recorder.record({ name: "message_sent" });
        return;
      case "plan_creation.start":
        if (result?.outcome === "created") reached(result.planCreation);
        return;
      case "plan_creation.quick_change":
        reached(result?.planCreation);
        return;
      case "plan_creation.set":
        reached(result?.planCreation);
        if (result?.status === "set" && request?.key === "week") weekAccepted(request);
        return;
      case "plan_creation.activate":
        if (result?.status === "activated") recorder.record({ name: "plan_created" });
        else reached(result?.planCreation);
        return;
      case "plan.list":
        if (Array.isArray(result?.changes)) remember(result.changes);
        return;
      case "plan_change.preview":
        if (result?.status === "previewed") remember([result.change]);
        return;
      case "plan_change.apply":
        if (result?.status === "applied") recorder.record(decided(result.changeId, "approved"));
        if (result?.status === "cancelled") recorder.record(decided(result.changeId, "rejected"));
        return;
      case "plan.calendar":
        if (request?.action === "approve-change" && result?.status === "change-approved") {
          recorder.record(decided(request.changeId, "approved"));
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

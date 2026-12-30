import type { ChatAttachmentComposerItem, ChatState } from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CHAT, type ChatSurface } from "../src/coach-chat/state";
import type { FreeCoachSignInAnswer } from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { CLOSED_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { followCoachUsageEvents } from "../src/usage-events/followers/coach";
import { tapUsageEvents } from "../src/usage-events/rpc-tap";
import { createCoachTap } from "../src/usage-events/taps/coach";
import { chatState, fakeCoach, OPEN_CHAT } from "./coach-chat-harness";
import { recordCoachUsage } from "./coach-usage-recording";
import { READY_ONBOARDING } from "./onboarding-fixture";

const STOPPED: ChatState["stopped"] = {
  turnId: "private-turn",
  messages: [],
  text: "Private text",
  reason: "stopped",
};
const SECRETS = ["private", "Private", "2031"];

describe("coach events that follow what is on screen", () => {
  const { setState } = useEnduragentStore;
  let usage: ReturnType<typeof recordCoachUsage>;
  let stop: () => void;

  const chat = (values: Partial<ChatState>, surface: Partial<ChatSurface> = {}) =>
    setState({ coachChat: { ...OPEN_CHAT, state: chatState(values), ...surface } });
  const wizard = (values: object) =>
    setState((state) => ({
      onboarding: {
        ...state.onboarding,
        wizard: { ...state.onboarding.wizard, ...values },
      } as never,
    }));

  beforeEach(() => {
    usage = recordCoachUsage();
    setState({
      activeView: "chat",
      coachChat: OPEN_CHAT,
      onboarding: READY_ONBOARDING,
      freeCoachFlows: FREE_COACH_FLOWS_START,
    });
    stop = followCoachUsageEvents(useEnduragentStore, usage.recorder);
  });
  afterEach(() => {
    stop();
    setState({
      coachChat: EMPTY_CHAT,
      onboarding: CLOSED_ONBOARDING,
      freeCoachFlows: FREE_COACH_FLOWS_START,
      activeView: "chat",
    });
    usage.stop(SECRETS);
  });

  it("counts a notice once while it stays, also after the athlete leaves Chat and comes back", () => {
    chat({ stopped: STOPPED });
    chat({ stopped: STOPPED, waiting: [] });
    setState({ activeView: "settings" });
    setState({ activeView: "chat" });
    expect(usage.named("chat_notice_shown")).toEqual([
      { name: "chat_notice_shown", properties: { kind: "stopped" } },
    ]);
    chat({});
    chat({ stopped: { ...STOPPED, turnId: "private-turn-2" } });
    expect(usage.named("chat_notice_shown")).toHaveLength(2);
  });

  it("waits for Chat to be open before it counts a notice", () => {
    setState({ activeView: "settings" });
    chat({ stopped: STOPPED });
    expect(usage.events).toEqual([]);
    setState({ activeView: "chat" });
    expect(usage.named("chat_notice_shown")).toHaveLength(1);
  });

  it.each([
    ["chat.open-failed", () => setState({ coachChat: { ...EMPTY_CHAT, link: "failed" } })],
    ["chat.history-failed", () => chat({}, { older: "failed" })],
    ["chat.messages-not-moved", () => chat({ migration: "failed" })],
    ["chat.send-failed", () => chat({}, { actions: { send: "failed" } })],
  ] as const)("counts %s once each time it appears", (where, fail) => {
    const shown = { name: "error_shown", properties: { where } };
    fail();
    fail();
    expect(usage.named("error_shown")).toEqual([shown]);
    chat({});
    fail();
    expect(usage.named("error_shown")).toEqual([shown, shown]);
  });

  const choose = (provider: string) =>
    setState((state) => ({
      onboarding: { ...state.onboarding, draft: { provider: { provider } } } as never,
    }));

  it("counts a failed ChatGPT sign-in only while ChatGPT is the AI on screen", () => {
    setState({ activeView: "settings" });
    choose("anthropic");
    wizard({ chatGptCredentialState: "stored", chatGptRuntimeState: "failed" });
    expect(usage.events).toEqual([]);
    choose("openai-codex");
    expect(usage.events).toEqual([
      { name: "error_shown", properties: { where: "setup.sign-in-failed" } },
    ]);
  });

  it.each([
    ["setup.sign-in-failed", { fixedError: "intervals-sign-in-timed-out" }],
    ["setup.save-failed", { fixedError: "model-runtime-unavailable" }],
  ] as const)("counts %s once for one error in Settings", (where, error) => {
    setState({ activeView: "settings" });
    wizard(error);
    wizard(error);
    expect(usage.events).toEqual([{ name: "error_shown", properties: { where } }]);
  });

  it("counts a setup status that could not be read", () => {
    setState({ activeView: "settings" });
    setState((state) => ({ onboarding: { ...state.onboarding, loadUnavailable: true } }));
    expect(usage.named("error_shown")).toEqual([
      { name: "error_shown", properties: { where: "setup.status-failed" } },
    ]);
  });

  it("counts a Google sign-in problem the athlete sees, and not a cancel", () => {
    const end = (status: string, lastFailure?: object) => {
      setState({ freeCoachFlows: { ...FREE_COACH_FLOWS_START, running: "sign-in" } });
      chat({ freeCoach: { ...FREE_COACH_SIGNED_OUT, lastFailure: lastFailure ?? null } as never });
      setState({ freeCoachFlows: { ...FREE_COACH_FLOWS_START, signIn: { status } as never } });
    };
    end("canceled");
    expect(usage.named("error_shown")).toEqual([]);
    end("failed", { kind: "sign-in", reason: "failed" });
    expect(usage.named("error_shown")).toEqual([
      { name: "error_shown", properties: { where: "free-coach.failed" } },
    ]);
  });

  it("names the free coach model when the app switches to it", () => {
    const active = (provider: string) =>
      setState((state) => ({
        onboarding: {
          ...state.onboarding,
          hasSuccessfulLoad: true,
          loading: false,
          configuration: { active: { provider, model: "private-model", kind: "custom" } },
        } as never,
      }));
    active("anthropic");
    active("enduragent-free");
    active("enduragent-free");
    expect(usage.named("model_changed")).toEqual([
      { name: "model_changed", properties: { provider: "enduragent-free", model: "custom" } },
    ]);
  });

  it("counts a failed sign-in in Settings, and nothing for one the athlete canceled", () => {
    setState({ activeView: "settings" });
    choose("openai-codex");
    wizard({ chatGptRefusal: "cancelled" });
    expect(usage.events).toEqual([]);
    wizard({ chatGptRefusal: "exchange-failed" });
    expect(usage.events).toEqual([
      { name: "error_shown", properties: { where: "setup.sign-in-failed" } },
    ]);
  });

  it.each([
    ["granted", "connected"],
    ["rotated", "connected"],
    ["noCredits", "no-credits"],
    ["paused", "paused"],
    ["canceled", "canceled"],
    ["failed", "failed"],
    ["reopened", null],
  ] as const)("reports a Google sign-in that ended as %s", (status, result) => {
    setState({ freeCoachFlows: { ...FREE_COACH_FLOWS_START, running: "sign-in" } });
    setState({
      freeCoachFlows: {
        ...FREE_COACH_FLOWS_START,
        signIn: { status } as FreeCoachSignInAnswer,
      },
    });
    expect(usage.named("sign_in_finished")).toEqual(
      result === null
        ? []
        : [{ name: "sign_in_finished", properties: { service: "google", result } }],
    );
  });

  it("counts a sign-out from the free coach only when it worked", () => {
    const signOut = (status: string) => {
      setState({ freeCoachFlows: { ...FREE_COACH_FLOWS_START, running: "sign-out" } });
      setState({ freeCoachFlows: { ...FREE_COACH_FLOWS_START, signOut: { status } as never } });
    };
    signOut("failed");
    expect(usage.events).toEqual([]);
    signOut("signed-out");
    expect(usage.events).toEqual([{ name: "free_coach_signed_out" }]);
  });

  it("counts a file with a password once", () => {
    const attachment = (attachmentId: string) =>
      ({
        attachmentId,
        displayName: "private.pdf",
        status: "blocked",
        reason: "encrypted_pdf",
      }) as unknown as ChatAttachmentComposerItem;
    const composer = (...attachments: ChatAttachmentComposerItem[]) =>
      ({ draft: { attachments } }) as unknown as ChatState["composer"];
    chat({ composer: composer() });
    chat({ composer: composer(attachment("private-1")) });
    chat({ composer: composer(attachment("private-1")) });
    expect(usage.events).toEqual([
      { name: "attachment_failed", properties: { reason: "password" } },
    ]);
  });
});

describe("coach events from coach calls", () => {
  let usage: ReturnType<typeof recordCoachUsage>;
  beforeEach(() => {
    usage = recordCoachUsage();
  });
  afterEach(() => usage.stop(SECRETS));

  const start = async () => {
    const coach = fakeCoach();
    const provider = tapUsageEvents(coach.clients, usage.recorder, [
      createCoachTap(usage.recorder),
    ]);
    const client = await provider.getClient();
    return async (method: string, request: object, result: unknown) => {
      coach.answer = () => result;
      if (method === "chat.act") coach.act = () => result as never;
      await client.call(method as never, request as never);
      for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    };
  };

  it("names Retry and Discard once the coach accepted them", async () => {
    const call = await start();
    const act = (kind: string, result: object) =>
      call("chat.act", { action: { kind, turnId: "private-turn" } }, result);
    await act("retry", { status: "accepted" });
    await act("discard", { status: "accepted" });
    await act("retry", { status: "refused", reason: "gone" });
    await act("stop", { status: "accepted" });
    expect(usage.events).toEqual(
      ["retry", "discard"].map((decision) => ({
        name: "reply_retry_decided",
        properties: { decision },
      })),
    );
  });

  const workout = (values: object = {}) => ({
    name: "Private workout",
    kind: "hard",
    date: "2031-05-14",
    minutes: 60,
    ...values,
  });
  const row = (after: object | null, extra: object = {}) => ({
    before: workout(),
    after,
    ...extra,
  });

  it.each([
    ["one-workout", { kind: "easy-ride" }, [row(workout({ minutes: 40 }))]],
    ["plan", { kind: "easy-ride" }, [row(workout({ name: "Private other" }))]],
    ["plan", { kind: "easy-ride" }, [row(workout({ date: "2031-05-15" }))]],
    ["plan", { kind: "easy-ride" }, [row(workout(), { keptEdit: {} })]],
    ["plan", { kind: "ftp" }, [row(workout({ minutes: 40 }))]],
    ["plan", { kind: "weekly-duration" }, [row(workout()), row(null)]],
    ["today-choice", { kind: "choose-workout" }, [row(workout())]],
  ] as const)("says %s for a change of intent and size", async (kind, intent, diff) => {
    const call = await start();
    const change = { changeId: "private-change", intent, diff };
    await call("plan_change.preview", {}, { status: "previewed", change });
    await call("plan_change.apply", {}, { status: "applied", changeId: "private-change" });
    expect(usage.events).toEqual([
      {
        name: "change_set_decided",
        properties: { decision: "approved", workout_count: diff.length, kind },
      },
    ]);
  });

  it.each([
    ["keep-edits", [{}], { kept_edits: "yes" }],
    ["replace-edits", [{}], { kept_edits: "no" }],
    ["replace-edits", [], {}],
  ] as const)("says if edits were kept: %s with %j", async (choice, shown, kept) => {
    const call = await start();
    const request = { action: "approve-change", changeId: "private-change", choice, shown };
    await call("plan.calendar", request, { status: "change-approved" });
    expect(usage.events).toEqual([
      {
        name: "change_set_decided",
        properties: { decision: "approved", workout_count: 0, ...kept },
      },
    ]);
  });

  it.each([
    [{ kind: "state", state: "chat" }],
    [{ kind: "change", change: { kind: "plan" } }],
    [{ kind: "change", change: { kind: "erased", state: "chat" } }],
  ])("knows the kind of a change the coach proposed in Chat: %j", async (shape) => {
    const coach = fakeCoach();
    const provider = tapUsageEvents(coach.clients, usage.recorder);
    const client = await provider.getClient();
    const seen: unknown[] = [];
    void client.call("chat.watch", { chatId: "desktop" }, { onEvent: (event) => seen.push(event) });
    const plan = {
      pending: [
        {
          changeId: "private-change",
          intent: { kind: "easy-ride" },
          diff: [row(workout({ minutes: 40 }))],
        },
      ],
    };
    const event = JSON.parse(
      JSON.stringify(shape).replaceAll('"chat"', JSON.stringify({ plan })),
    ) as { change?: { kind: string; plan?: unknown } };
    if (event.change?.kind === "plan") event.change.plan = plan;
    coach.watches.at(-1)?.send(event as never);
    expect(seen).toEqual([event]);
    coach.answer = () => ({ status: "applied", changeId: "private-change" });
    await client.call("plan_change.apply", {} as never);
    await vi.waitFor(() => expect(usage.events).toHaveLength(1));
    expect(usage.events[0]?.properties).toMatchObject({ kind: "one-workout" });
  });
});

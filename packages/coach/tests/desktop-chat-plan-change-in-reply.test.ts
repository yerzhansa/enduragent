import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ChatState } from "@enduragent/coach-contract";
import type { IntentTranslationPort, PlanChangeCheckResult } from "@enduragent/engine";
import { createInvocationCoordinator } from "../src/daemon/invocation-coordinator.js";
import { createPlanChangeInReply } from "../src/desktop-chat/plan-change-in-reply.js";
import { createPlanChangePreview } from "../src/plan-change-preview.js";
import { desktopChatPorts } from "./helpers/desktop-chat-ports.js";
import { firstState, openOldDesktopHome } from "./helpers/old-desktop-homes.js";
import { planWithChanges } from "./helpers/plan-with-changes.js";
import { openCoach, type Reply } from "./helpers/record-old-desktop-home.js";

const SHORTER = {
  outcome: "understood",
  title: "Did I read this right?",
  body: "No ride is longer than half an hour.",
  value: { kind: "longest-workout", minutes: 30 },
} as const;
const UNCLEAR = {
  outcome: "ask",
  title: "Which day?",
  body: "Which day do you mean?",
  value: null,
} as const;

type Request = Parameters<Reply>[0];

async function checkPlanChange({ options }: Request): Promise<PlanChangeCheckResult> {
  const execute = options.tools?.request_plan_change?.execute;
  if (execute === undefined) throw new Error("The Coach has no check of a Plan change.");
  return (await execute(
    {},
    { toolCallId: "check-1", messages: [], experimental_context: options.context },
  )) as PlanChangeCheckResult;
}

async function coachWithPlan(answer: (request: Request) => Promise<unknown>, newChat = "1") {
  const results: PlanChangeCheckResult[] = [];
  const old = await openOldDesktopHome("plan-check", newChat, {
    reply: async (request) => {
      if (request.options.caller === "intent-translation")
        return JSON.stringify(await answer(request));
      if (request.options.tools !== undefined) results.push(await checkPlanChange(request));
      return "I looked at your Plan.";
    },
  });
  onTestFinished(old.close);
  const chat = (message: string) => {
    let turnId = "";
    let started = (): void => undefined;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const events: string[] = [];
    const reply = old.coach.engine.chat({ chatId: "desktop", message }, (event) => {
      events.push(event.type);
      if (turnId === "" && "turnId" in event) {
        turnId = event.turnId;
        started();
      }
    });
    return { reply, running, events, turnId: () => turnId };
  };
  const restart = async () => {
    await old.quit();
    const coach = await openCoach(old.home, async () => "Hello.", {
      env: { ENDURAGENT_NEW_CHAT: "1" },
      now: () => Date.parse("1998-03-03T11:00:00.000Z"),
    });
    const desktop = coach.desktopChat?.({
      invocations: createInvocationCoordinator(),
      recorded: (target) => target,
    });
    const state = await firstState(desktop);
    desktop?.close();
    await coach.shut();
    return state;
  };
  return { ...old, state: () => firstState(old.chat), restart, results, talk: chat };
}

function held() {
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered = (): void => undefined;
  const reached = new Promise<void>((resolve) => {
    entered = resolve;
  });
  return { release, released, entered, reached };
}

function entryAfterPlace(state: ChatState) {
  const [change] = state.plan?.pending ?? [];
  const place = state.planPlaces.find(({ changeId }) => changeId === change?.changeId);
  return state.items.find(({ seq }) => seq === place?.afterSeq)?.entry;
}

describe("a Plan change that the athlete asks for in Chat, in the real coach process", () => {
  it("the card of a real check stands after its reply, not above the message", async () => {
    const coach = await coachWithPlan(async () => SHORTER);
    const turn = coach.talk("Keep every ride under half an hour");
    await turn.reply;

    const state = await coach.state();
    expect(coach.results).toMatchObject([{ status: "card" }]);
    expect(state.plan?.pending).toHaveLength(1);
    expect(entryAfterPlace(state)).toMatchObject({ turnId: turn.turnId() });
    expect(state.items.at(-1)?.entry).toEqual(entryAfterPlace(state));
    expect(turn.events).not.toContain("plan-change-requested");

    const later = await coach.restart();
    expect(later.plan?.pending).toEqual(state.plan?.pending);
    expect(later.items.at(-1)?.entry).toMatchObject({ turnId: turn.turnId() });
    expect(entryAfterPlace(later)).toEqual(later.items.at(-1)?.entry);
  });

  it("the check runs inside the reply: a save of the AI settings waits for it, and both end", async () => {
    const check = held();
    const coach = await coachWithPlan(async () => {
      check.entered();
      await check.released;
      return SHORTER;
    });
    const save = (model: string) => coach.coach.operations.configureRuntime({ llm: { model } });
    await save("claude-sonnet-5");
    const turn = coach.talk("Keep every ride under half an hour");
    await check.reached;

    expect(await save("claude-opus-5")).toMatchObject({ reason: "busy-replying" });
    const order: string[] = [];
    const sameModel = save("claude-sonnet-5").finally(() => order.push("settings"));
    const ended = turn.reply.finally(() => order.push("reply"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toEqual([]);
    check.release();
    await Promise.all([ended, sameModel]);

    expect(order).toEqual(["reply", "settings"]);
    expect(coach.results).toMatchObject([{ status: "card" }]);
    expect(await save("claude-opus-5")).toMatchObject({ status: "applied" });
  });

  it("the check starts, Stop ends it with no card, and the next request makes one", async () => {
    const check = held();
    let checks = 0;
    const coach = await coachWithPlan(async () => {
      checks += 1;
      if (checks > 1) return SHORTER;
      check.entered();
      await check.released;
      return SHORTER;
    });
    const stopped = coach.talk("Keep every ride under half an hour");
    const ended = stopped.reply.catch((error: unknown) => error);
    await Promise.all([stopped.running, check.reached]);

    await coach.coach.engine.stopChat?.({ chatId: "desktop", turnId: stopped.turnId() });
    await ended;
    check.release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await coach.state()).plan?.pending).toEqual([]);

    await coach.talk("Keep every ride under half an hour").reply;
    expect(coach.results).toMatchObject([{ status: "card" }]);
    expect((await coach.state()).plan?.pending).toHaveLength(1);
  });

  it("with the switch off, the window starts the check after the reply, as today", async () => {
    const coach = await coachWithPlan(async () => SHORTER, "0");
    const turn = coach.talk("Keep every ride under half an hour");
    await turn.reply;

    expect(coach.results).toEqual([{ status: "requested" }]);
    expect(turn.events).toContain("plan-change-requested");
    expect((await coach.coach.operations["plan.list"]?.({}))?.changes).toEqual([]);
  });
});

describe("the check of a Plan change in a reply", () => {
  async function replies(
    answers: readonly unknown[] = [SHORTER],
    calendarAnswer?: Promise<unknown>,
  ) {
    const h = await desktopChatPorts();
    onTestFinished(() => h.close());
    const calendar: IntentTranslationPort = {
      translateIntent: async (_text, schema) => schema.parse(await calendarAnswer),
    };
    const plan = await planWithChanges({ store: h.store, translator: calendar });
    const left = [...answers];
    const beforeAnswer = { run: async (): Promise<void> => undefined };
    const aiCalls = vi.fn();
    const intentTranslator: IntentTranslationPort = {
      translateIntent: async (text, schema) => {
        aiCalls(text);
        await beforeAnswer.run();
        const answer = left.shift();
        return answer === undefined ? null : schema.parse(answer);
      },
    };
    const signalled: string[] = [];
    h.ports.signals.listen(({ kind }) => signalled.push(kind));
    const port = createPlanChangeInReply(() => ({
      ...h.ports,
      planChangeInReply: createPlanChangePreview(plan.changeInput),
      bundle: () => ({ ...h.ports.bundle(), intentTranslator }),
    })).enginePorts.planChangeInReply;
    if (port === undefined) throw new Error("The reply has no check.");
    const budget = {
      chargeGenerateCall: () => undefined,
      chargeAttempt: () => undefined,
      checkDeadline: () => undefined,
      remainingMs: () => 60_000,
    };
    return {
      ...plan,
      beforeAnswer,
      aiCalls,
      signalled,
      check: (turnId: string, stop = new AbortController()) =>
        port.check({ turnId, text: "Shorter rides", signal: stop.signal, budget }),
      changeIds: async () =>
        (await plan.creation["plan.list"]({})).changes.map(({ changeId, status }) => [
          changeId,
          status,
        ]),
    };
  }

  it("makes one card, tells the Coach what it changes, and changes no training", async () => {
    const t = await replies();
    const before = await t.store.all("SELECT * FROM plan_workout ORDER BY id");

    const result = await t.check("turn-1");

    if (result.status !== "card") throw new Error(`No card: ${result.status}`);
    expect(await t.changeIds()).toEqual([[result.changeId, "pending"]]);
    expect(result.summary).toMatch(/Workouts that change: \d+\. The card waits for the athlete\./u);
    expect(result.summary).toMatch(/- .+, 1998-09-\d\d, \d+ min -> .+, 30 min/u);
    expect(t.signalled).toEqual(["rest"]);
    expect(await t.store.all("SELECT * FROM plan_workout ORDER BY id")).toEqual(before);
  });

  it("unclear returns the question", async () => {
    const t = await replies([UNCLEAR]);

    expect(await t.check("turn-1")).toEqual({
      status: "unclear",
      question: "Which day do you mean?",
    });
    expect(await t.changeIds()).toEqual([]);
    expect(t.signalled).toEqual([]);
  });

  it("a change that the Plan cannot make returns the reason", async () => {
    const t = await replies([{ ...SHORTER, value: { kind: "easy-ride", date: "1998-09-04" } }]);
    const result = await t.check("turn-1");
    expect(result).toMatchObject({ status: "not-possible", reason: expect.any(String) });
    expect(JSON.stringify(result)).not.toContain("The Plan cannot make this change.");
    expect(await t.changeIds()).toEqual([]);
  });

  it("an AI that gives no answer returns failed", async () => {
    const t = await replies([]);
    expect(await t.check("turn-1")).toEqual({ status: "failed" });
  });

  it("one waiting Plan Change returns one-at-a-time and makes no second card, with no call of the AI", async () => {
    const t = await replies();
    const calendar = await t.preview({ kind: "longest-workout", minutes: 60 });

    expect(await t.check("turn-1")).toEqual({
      status: "one-at-a-time",
      waitingTitle: calendar.title,
    });
    expect(await t.changeIds()).toEqual([[calendar.changeId, "pending"]]);
    expect(t.aiCalls).not.toHaveBeenCalled();
  });

  it("a Plan Change that Calendar makes during the check stays the only one", async () => {
    const t = await replies();
    let calendar = "";
    t.beforeAnswer.run = async () => {
      calendar = (await t.preview({ kind: "longest-workout", minutes: 60 })).changeId;
    };

    expect(await t.check("turn-1")).toMatchObject({ status: "one-at-a-time" });
    expect(await t.changeIds()).toEqual([[calendar, "pending"]]);
  });

  it("a check that Calendar started keeps running and gets its own answer", async () => {
    const answer = held();
    const t = await replies(
      [SHORTER, SHORTER],
      answer.released.then(() => SHORTER),
    );
    const request = {
      commandId: "calendar-check",
      planId: t.planId,
      expectedVersion: await t.version(),
      request: { kind: "text", text: "Rides under half an hour" },
    } as const;
    const started = held();
    const calendar = t.changes["plan_change.preview"](request, () => started.entered());
    await started.reached;

    const busy = { status: "one-at-a-time", waitingTitle: "Rides under half an hour" };
    expect(await t.check("turn-1")).toEqual(busy);
    answer.release();
    expect(await calendar).toMatchObject({ status: "checked", pendingCheck: { state: "ready" } });
    expect(await t.changeIds()).toEqual([]);
  });

  it("a check that Calendar starts during the check of the reply also gets its own answer", async () => {
    const answer = held();
    const t = await replies(
      [SHORTER],
      answer.released.then(() => SHORTER),
    );
    const started = held();
    let calendar: Promise<unknown> | undefined;
    t.beforeAnswer.run = async () => {
      calendar = t.changes["plan_change.preview"](
        {
          commandId: "calendar-check",
          planId: t.planId,
          expectedVersion: 1,
          request: { kind: "text", text: "Rides under half an hour" },
        },
        () => started.entered(),
      );
      await started.reached;
    };

    expect(await t.check("turn-1")).toMatchObject({ status: "one-at-a-time" });
    answer.release();
    expect(await calendar).toMatchObject({ status: "checked", pendingCheck: { state: "ready" } });
    expect(await t.changeIds()).toEqual([]);
  });

  it.each(["apply", "cancel"] as const)(
    "Retry after a reply that made a card makes no second card, also after the athlete's %s",
    async (decision) => {
      const t = await replies([SHORTER, SHORTER]);
      const first = await t.check("turn-1");
      if (first.status !== "card") throw new Error(`No card: ${first.status}`);

      expect(await t.check("turn-1")).toEqual(first);
      await t.decide(first.changeId, decision);
      const again = await t.check("turn-1");

      expect(again).toMatchObject({ status: "card", changeId: first.changeId });
      expect(again).not.toEqual(first);
      expect(await t.changeIds()).toHaveLength(1);
      expect(t.aiCalls).toHaveBeenCalledOnce();
      expect(await t.check("turn-2")).toMatchObject({ status: "card" });
      expect(await t.changeIds()).toHaveLength(2);
    },
  );

  it("Stop just before the card is saved leaves no card, and Retry makes it", async () => {
    const t = await replies([SHORTER, SHORTER]);
    const stop = new AbortController();
    const { run } = t.store;
    vi.spyOn(t.store, "run").mockImplementation(async (sql, params) => {
      if (sql.includes("INSERT INTO plan_change")) stop.abort();
      return run(sql, params);
    });

    await expect(t.check("turn-1", stop)).rejects.toMatchObject({ name: "AbortError" });
    expect(await t.changeIds()).toEqual([]);
    expect(t.signalled).toEqual([]);

    expect(await t.check("turn-1")).toMatchObject({ status: "card" });
    expect(await t.changeIds()).toHaveLength(1);
  });

  it("with no active Plan it says so", async () => {
    const t = await replies();
    await t.creation["plan.close"]({
      commandId: "close-plan",
      planId: t.planId,
      expectedVersion: await t.version(),
    });
    expect(await t.check("turn-1")).toEqual({ status: "no-plan" });
  });
});

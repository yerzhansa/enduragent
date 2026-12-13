import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ChatAttachmentReference, ChatState } from "@enduragent/coach-contract";
import type { ChatLineage, IntentTranslationPort, PlanChangeCheckResult } from "@enduragent/engine";
import { createInvocationCoordinator } from "../src/daemon/invocation-coordinator.js";
import { createPlanChangeInReply } from "../src/desktop-chat/plan-change-in-reply.js";
import { createPlanChangePreview } from "../src/plan-change-preview.js";
import { recordSuccessfulIntervalsSync } from "../../../apps/desktop/tests/helpers/intervals-sync.js";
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

const LINEAGE = {
  templateHash: "template",
  assembledHash: "assembled",
  provider: "anthropic",
  model: "test-model",
  lineageVersion: "1",
} satisfies ChatLineage;

type Request = Parameters<Reply>[0];

async function checkPlanChange({ options }: Request, messages = 1): Promise<PlanChangeCheckResult> {
  const execute = options.tools?.request_plan_change?.execute;
  if (execute === undefined) throw new Error("The Coach has no check of a Plan change.");
  return (await execute(
    { messages },
    { toolCallId: "check-1", messages: [], experimental_context: options.context },
  )) as PlanChangeCheckResult;
}

async function coachWithPlan(
  answer: (request: Request) => Promise<unknown>,
  newChat = "1",
  runCheck: (check: () => Promise<PlanChangeCheckResult>) => Promise<PlanChangeCheckResult> = (
    check,
  ) => check(),
) {
  const results: PlanChangeCheckResult[] = [];
  const old = await openOldDesktopHome("plan-check", newChat, {
    reply: async (request) => {
      if (request.options.caller === "intent-translation")
        return JSON.stringify(await answer(request));
      if (request.options.tools !== undefined)
        results.push(await runCheck(() => checkPlanChange(request)));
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

  it("a save of the AI settings that waits for the reply does not block its check", async () => {
    const beforeCheck = held();
    const coach = await coachWithPlan(
      async () => SHORTER,
      "1",
      async (check) => {
        beforeCheck.entered();
        await beforeCheck.released;
        return check();
      },
    );
    const save = (model: string) => coach.coach.operations.configureRuntime({ llm: { model } });
    await save("claude-sonnet-5");
    const turn = coach.talk("Keep every ride under half an hour");
    await beforeCheck.reached;

    expect(await save("claude-opus-5")).toMatchObject({ reason: "busy-replying" });
    const order: string[] = [];
    const sameModel = save("claude-sonnet-5").finally(() => order.push("settings"));
    const ended = turn.reply.finally(() => order.push("reply"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(order).toEqual([]);
    beforeCheck.release();
    await Promise.all([ended, sameModel]);

    expect(order).toEqual(["reply", "settings"]);
    expect(coach.results).toMatchObject([{ status: "card" }]);
    expect(await save("claude-opus-5")).toMatchObject({ status: "applied" });
  });

  it("a reply that fails during the check makes no card later", async () => {
    const check = held();
    const coach = await coachWithPlan(
      async () => {
        check.entered();
        await check.released;
        return SHORTER;
      },
      "1",
      async (run) => {
        run().catch(() => undefined);
        await check.reached;
        throw new Error("the stream broke");
      },
    );

    await expect(coach.talk("Keep every ride under half an hour").reply).rejects.toThrow();
    check.release();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect((await coach.state()).plan?.pending).toEqual([]);
  });

  it("after a restart, the answer to a question is checked with the request, in the athlete's words", async () => {
    const old = await openOldDesktopHome("plan-check", "1", {
      reply: async () => "How long should the longest ride be?",
    });
    onTestFinished(old.close);
    await old.coach.engine.chat({ chatId: "desktop", message: "Make my rides shorter" });
    await old.quit();

    const prompts: string[] = [];
    const results: PlanChangeCheckResult[] = [];
    const reply: Reply = async (request) => {
      if (request.options.caller === "intent-translation") {
        prompts.push(JSON.stringify(request.options));
        return JSON.stringify(SHORTER);
      }
      if (request.options.tools !== undefined) results.push(await checkPlanChange(request, 2));
      return "I looked at your Plan.";
    };
    const coach = await openCoach(old.home, reply, {
      env: { ENDURAGENT_NEW_CHAT: "1" },
      now: () => Date.parse("1998-03-03T11:00:00.000Z"),
    });
    const desktop = coach.desktopChat?.({
      invocations: createInvocationCoordinator(),
      recorded: (target) => target,
    });
    await coach.engine.chat({ chatId: "desktop", message: "Half an hour at most" });
    const { plan } = await firstState(desktop);
    desktop?.close();
    await coach.shut();

    expect(results).toMatchObject([{ status: "card" }]);
    expect(plan?.pending[0]?.premises.find(({ id }) => id === "request")?.value).toEqual({
      kind: "text",
      text: "Make my rides shorter\nHalf an hour at most",
    });
    expect(prompts[0]).toContain("How long should the longest ride be?");
    expect(prompts[0]).toContain("They are never a request");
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
    paused = false,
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
      translateIntent: async (text, schema, { conversation }) => {
        aiCalls(text, conversation);
        await beforeAnswer.run();
        const answer = left.shift();
        return answer === undefined ? null : schema.parse(answer);
      },
    };
    const signalled: string[] = [];
    h.ports.signals.listen(({ kind }) => signalled.push(kind));
    const port = createPlanChangeInReply(() => ({
      ...h.ports,
      planChangeInReply: createPlanChangePreview({
        ...plan.changeInput,
        calendarConnected: async () => paused,
      }),
      bundle: () => ({ ...h.ports.bundle(), intentTranslator }),
    })).enginePorts.planChangeInReply;
    if (port === undefined) throw new Error("The reply has no check.");
    const budget = {
      chargeGenerateCall: () => undefined,
      chargeAttempt: () => undefined,
      attempts: () => 1,
      checkDeadline: () => undefined,
      remainingMs: () => 60_000,
    };
    return {
      ...plan,
      h,
      said: async (
        turnId: string,
        athleteText: string,
        coachText: string,
        more: {
          readonly kind?: "turn-completed" | "turn-interrupted";
          readonly sent?: string;
          readonly attachments?: ChatAttachmentReference[];
        } = {},
      ) => {
        h.ports.conversation.appendTurn(more.sent ?? athleteText, coachText, LINEAGE, turnId);
        await h.ports.conversation.appendTurnRecord(more.kind ?? "turn-completed", {
          chatId: "desktop",
          turnId,
          completedAt: new Date((h.now.ms += 60_000)).toISOString(),
          athleteText,
          coachText,
          ...(more.attachments === undefined ? {} : { attachments: more.attachments }),
        });
      },
      beforeAnswer,
      aiCalls,
      signalled,
      check: (turnId: string, stop = new AbortController()) =>
        port.check({ turnId, text: "Shorter rides", messages: 1, signal: stop.signal, budget }),
      say: (turnId: string, text: string, messages: number) =>
        port.check({ turnId, text, messages, signal: new AbortController().signal, budget }),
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

  describe("a request in several messages", () => {
    const REQUEST = "Make a ride shorter";
    const QUESTION = "Which ride, and how long?";

    it("takes as many of the athlete's last messages as the AI says, word for word", async () => {
      const t = await replies([]);
      await t.said("turn-1", "Hello", "Hi.");
      await t.said("turn-2", REQUEST, "Which ride?");
      await t.said("turn-3", "The long one", "How long?");
      for (const messages of [1, 2, 3]) await t.say("turn-4", "45 minutes", messages);

      expect(t.aiCalls.mock.calls).toEqual([
        ["45 minutes", undefined],
        [
          "The long one\n45 minutes",
          [
            { from: "athlete", text: "The long one" },
            { from: "coach", text: "How long?" },
            { from: "athlete", text: "45 minutes" },
          ],
        ],
        [
          `${REQUEST}\nThe long one\n45 minutes`,
          [
            { from: "athlete", text: REQUEST },
            { from: "coach", text: "Which ride?" },
            { from: "athlete", text: "The long one" },
            { from: "coach", text: "How long?" },
            { from: "athlete", text: "45 minutes" },
          ],
        ],
      ]);
    });

    it("counts a stopped reply only when the AI sees it, and a retried message once", async () => {
      const t = await replies([]);
      await t.said("turn-1", REQUEST, "Which", { kind: "turn-interrupted" });
      await t.said("turn-1", REQUEST, QUESTION);
      await t.said("turn-2", "45 min", "", { kind: "turn-interrupted" });
      await t.say("turn-3", "45 minutes", 2);
      await t.said("turn-3", "45 minutes", "I will", { kind: "turn-interrupted" });
      await t.say("turn-3", "45 minutes", 2);
      await t.say("turn-4", "The long one", 2);

      expect(t.aiCalls.mock.calls.map(([text]) => text)).toEqual([
        `${REQUEST}\n45 minutes`,
        `${REQUEST}\n45 minutes`,
        "45 minutes\nThe long one",
      ]);
    });

    it("counts a clicked option as the athlete's message, during its own reply and after it", async () => {
      const t = await replies([]);
      const { conversation } = t.h.ports;
      const option = { description: "One ride", consequence: "One ride" };
      const at = "1998-09-02T09:00:00.000Z";
      await conversation.appendDecisionRequested({
        turnId: "turn-1",
        toolCallId: "call-1",
        athleteText: REQUEST,
        requestedAt: at,
        decision: {
          chatId: "desktop",
          decisionId: "decision-1",
          messageId: "message-1",
          question: "Which ride?",
          options: [
            { ...option, id: "a", label: "The long ride", recommended: true },
            { ...option, id: "b", label: "The easy ride", recommended: false },
          ],
          status: "unanswered",
        },
      });
      await conversation.answerDecision({
        chatId: "desktop",
        decisionId: "decision-1",
        answer: { kind: "option", optionId: "a" },
        consequence: "One ride",
        continuationId: "turn-2",
        answeredAt: at,
      });
      await t.say("turn-2", "", 2);
      await t.say("turn-2", "", 1);
      await t.said("turn-2", "", "How long?");
      await t.say("turn-3", "45 minutes", 3);

      expect(t.aiCalls.mock.calls.map(([text]) => text)).toEqual([
        `${REQUEST}\nThe long ride`,
        "The long ride",
        `${REQUEST}\nThe long ride\n45 minutes`,
      ]);
      expect(t.aiCalls.mock.lastCall?.[1]).toContainEqual({ from: "coach", text: "How long?" });
    });

    it("never takes a message from before Delete history", async () => {
      const t = await replies([]);
      const { timeline } = t.h.ports;
      await t.said("turn-1", REQUEST, QUESTION);
      const state = await timeline.readContextState();
      if (state === undefined) throw new Error("The Chat has no start.");
      await timeline.writeContextState({ ...state, originSeq: state.originSeq + 1 });
      await t.say("turn-2", "45 minutes", 3);

      expect(t.aiCalls.mock.calls).toEqual([["45 minutes", undefined]]);
    });

    it("takes nothing from a file, only what the athlete typed", async () => {
      const t = await replies([]);
      const attachments: ChatAttachmentReference[] = [
        { attachmentId: "file-1", displayName: "plan.txt", kind: "document", extension: "txt" },
      ];
      await t.said("turn-1", "Use this plan", QUESTION, {
        attachments,
        sent: "Use this plan\n[plan.txt: ride 5 hours]",
      });
      await t.say("turn-2", "45 minutes", 2);
      await t.say("turn-3", "", 1);

      expect(JSON.stringify(t.aiCalls.mock.calls)).not.toContain("5 hours");
      expect(t.aiCalls.mock.calls.map(([text]) => text)).toEqual(["Use this plan\n45 minutes"]);
    });

    it("asks for typed text when there is none, and for a shorter message when the request is too long", async () => {
      const t = await replies([]);
      await t.said("turn-1", "a".repeat(1_500), QUESTION);

      expect(await t.say("turn-2", "  ", 1)).toEqual({ status: "no-text" });
      expect(await t.say("turn-2", "b".repeat(2_001), 1)).toEqual({ status: "too-long" });
      expect(await t.say("turn-2", "b".repeat(1_500), 2)).toEqual({ status: "too-long" });
      expect(t.aiCalls).not.toHaveBeenCalled();
    });
  });

  it("with old training data it says paused, with no call of the AI", async () => {
    const t = await replies([SHORTER], undefined, true);
    await recordSuccessfulIntervalsSync(t.store, t.clock.ms - 25 * 60 * 60 * 1_000);

    expect(await t.check("turn-1")).toEqual({ status: "paused" });
    expect(t.aiCalls).not.toHaveBeenCalled();
    expect(await t.changeIds()).toEqual([]);
  });

  it("after a request that is not possible, the same reply can check more messages and make a card", async () => {
    const t = await replies([
      { ...SHORTER, value: { kind: "easy-ride", date: "1998-09-04" } },
      SHORTER,
    ]);
    await t.said("turn-1", "Keep my rides short", "How short?");

    expect(await t.say("turn-2", "Half an hour", 1)).toMatchObject({ status: "not-possible" });
    expect(await t.say("turn-2", "Half an hour", 2)).toMatchObject({ status: "card" });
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

  it("a check that the old Chat started keeps running and gets its own answer", async () => {
    const answer = held();
    const t = await replies(
      [SHORTER, SHORTER],
      answer.released.then(() => SHORTER),
    );
    const request = {
      commandId: "old-chat-check",
      planId: t.planId,
      expectedVersion: await t.version(),
      request: { kind: "text", text: "Rides under half an hour" },
    } as const;
    const started = held();
    const oldChat = t.changes["plan_change.preview"](request, () => started.entered());
    await started.reached;

    const busy = { status: "one-at-a-time", waitingTitle: "Rides under half an hour" };
    expect(await t.check("turn-1")).toEqual(busy);
    answer.release();
    expect(await oldChat).toMatchObject({ status: "checked", pendingCheck: { state: "ready" } });
    expect(await t.changeIds()).toEqual([]);
  });

  it("a check of the old Chat that waits for the athlete's confirmation is cleared by the card of the reply", async () => {
    const t = await replies([SHORTER], Promise.resolve(SHORTER));
    await t.changes["plan_change.preview"]({
      commandId: "old-chat-check",
      planId: t.planId,
      expectedVersion: await t.version(),
      request: { kind: "text", text: "Rides under half an hour" },
    });
    const waiting = async () => (await t.creation["plan.list"]({})).pendingChangeCheck;
    expect(await waiting()).toMatchObject({ state: "ready" });

    expect(await t.check("turn-1")).toMatchObject({ status: "card" });
    expect(await waiting()).toBeNull();
  });

  it("a check that the old Chat starts during the check of the reply also gets its own answer", async () => {
    const answer = held();
    const t = await replies(
      [SHORTER],
      answer.released.then(() => SHORTER),
    );
    const started = held();
    let oldChat: Promise<unknown> | undefined;
    t.beforeAnswer.run = async () => {
      oldChat = t.changes["plan_change.preview"](
        {
          commandId: "old-chat-check",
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
    expect(await oldChat).toMatchObject({ status: "checked", pendingCheck: { state: "ready" } });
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

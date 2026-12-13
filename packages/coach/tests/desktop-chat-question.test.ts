import { afterEach, describe, expect, it } from "vitest";
import type { ChatState } from "@enduragent/coach-contract";
import { gate, liveChat, NO_AI, refuses, steady, type LiveChat } from "./helpers/live-chat.js";
import { required } from "./helpers/record-old-desktop-home.js";

const ACCEPTED = { status: "accepted" };
const GONE = { status: "refused", reason: "gone" };

const questionsOf = ({ items }: ChatState) =>
  items.filter(({ entry }) => entry.kind === "decision-requested");

describe("Coach questions, in the real coach process", () => {
  let live: LiveChat;
  afterEach(() => live.close());

  const asked = async () => {
    const { question, items } = await live.until(({ question }) => question?.answer, "open");
    const entry = items.find(({ seq }) => seq === question?.entrySeq)?.entry;
    const options = entry?.kind === "decision-requested" ? entry.decision.options : [];
    await live.quiet();
    return {
      questionId: question?.questionId ?? "",
      optionId: (label: string) => options.find((option) => option.label === label)?.id ?? "",
    };
  };
  const open = async () => {
    live = await liveChat("plan-check");
    live.ai.reply = live.asksWhichDay;
    await live.send("Where does my long ride go?");
    const question = await asked();
    live.ai.asked.length = 0;
    return question;
  };

  it("an option is one queue item, and the first of two answers counts", async () => {
    const { questionId, optionId } = await open();
    live.ai.reply = refuses;
    const answer = (label: string) =>
      live.act({ kind: "answer-option", questionId, optionId: optionId(label) });
    expect(await Promise.all([answer("Sunday"), answer("Saturday"), answer("Sunday")])).toEqual([
      ACCEPTED,
      GONE,
      ACCEPTED,
    ]);
    const state = await live.until(({ sending }) => sending.kind, "ai-refused");
    expect(state).toMatchObject({
      waiting: [{ kind: "option", questionId }],
      question: { questionId, answer: "option-waiting", optionId: optionId("Sunday") },
    });
    live.ai.reply = steady;
    await live.act({ kind: "recheck-ai" });
    await expect.poll(() => live.ai.asked).toHaveLength(2);
    expect(live.ai.asked[1]).toContain("Sunday");
    const after = await live.quiet();
    expect(after).toMatchObject({ question: null, waiting: [], stopped: null });
    expect(await answer("Saturday")).toEqual(GONE);
  });

  it("a click on an option does not count as a message, as in the app of today, and a typed answer does", async () => {
    const { questionId, optionId } = await open();
    live.events.length = 0;
    live.ai.reply = live.asksWhichDay;
    await live.act({ kind: "answer-option", questionId, optionId: optionId("Sunday") });
    const second = await live.until((state) => state.question?.questionId !== questionId, true);
    await live.quiet();
    expect(live.ai.asked).toHaveLength(1);
    expect(live.events.map(({ name }) => name)).toEqual(["coach_reply_finished"]);
    live.events.length = 0;
    live.ai.reply = steady;
    const seenQuestionId = second.question?.questionId ?? "";
    await live.send("Friday is better.", { seenQuestionId });
    await expect.poll(() => live.ai.asked).toHaveLength(2);
    expect((await live.quiet()).question).toBeNull();
    expect(live.events.map(({ name }) => name).sort()).toEqual([
      "coach_reply_finished",
      "message_sent",
    ]);
  });

  it("an option that waits can be skipped, and it gets no reply", async () => {
    const { questionId, optionId } = await open();
    live.ai.reply = refuses;
    await live.act({ kind: "answer-option", questionId, optionId: optionId("Sunday") });
    await live.until(({ sending }) => sending.kind, "ai-refused");
    const count = live.ai.asked.length;
    live.ai.reply = steady;
    expect(await live.act({ kind: "skip-question", questionId })).toEqual(ACCEPTED);
    expect(await live.act({ kind: "skip-question", questionId })).toEqual(ACCEPTED);
    await live.act({ kind: "recheck-ai" });
    await live.waits(15_000);
    expect(await live.state()).toMatchObject({ question: null, waiting: [], reply: null });
    expect(live.ai.asked).toHaveLength(count);
  });

  it("a message that waited before the question does not answer it", async () => {
    const first = gate();
    live = await liveChat("plan-check", {
      reply: async (request) => {
        await first.opened;
        return live.ai.asked.length === 1 ? live.asksWhichDay(request) : "Rest well.";
      },
    });
    await live.send("Where does my long ride go?");
    await live.asked(["Where does my long ride go?"]);
    await live.send("I am tired today.");
    first.open();
    await live.asked(["Where does my long ride go?", "I am tired today."]);
    const state = await live.quiet();
    expect(state).toMatchObject({ question: { answer: "open" }, waiting: [], stopped: null });
    expect(state.items.at(-1)?.entry).toMatchObject({ coachText: "Rest well." });
  });

  it("a message that saw the question answers it and gets one reply", async () => {
    const { questionId, optionId } = await open();
    const first = gate();
    live.ai.reply = () => first.opened.then(steady);
    await live.send("Friday is better.", { seenQuestionId: questionId });
    await live.asked(["Friday is better."]);
    expect((await live.state()).question).toBeNull();
    await live.send("Or Monday.", { seenQuestionId: questionId });
    expect((await live.state()).waiting).toMatchObject([{ answersQuestionId: null }]);
    expect(
      await live.act({ kind: "answer-option", questionId, optionId: optionId("Sunday") }),
    ).toEqual(GONE);
    first.open();
    await live.asked(["Friday is better.", "Or Monday."]);
    const { items } = await live.quiet();
    const answers = items.filter(({ entry }) => entry.kind === "decision-answered");
    expect(answers.map(({ entry }) => entry)).toMatchObject([{ answer: { kind: "message" } }]);
  });

  it("a message that waits with its answer says so, and the question opens again when it is removed", async () => {
    const { questionId } = await open();
    await live.spendsMoreThan(2);
    const submissionId = await live.send("Friday is better.", { seenQuestionId: questionId });
    expect(await live.state()).toMatchObject({
      waiting: [{ answersQuestionId: questionId }],
      question: { questionId, answer: "message-waiting" },
    });
    const second = await live.send("Or Monday.", { seenQuestionId: questionId });
    expect((await live.state()).waiting[1]).toMatchObject({ answersQuestionId: null });
    await live.act({ kind: "remove", submissionId: second });
    expect(await live.act({ kind: "remove", submissionId })).toEqual(ACCEPTED);
    expect(await live.state()).toMatchObject({
      waiting: [],
      question: { questionId, answer: "open" },
    });
  });

  it("a typed answer whose reply the AI refused leaves the question answered when it is removed", async () => {
    const { questionId, optionId } = await open();
    live.ai.reply = refuses;
    const submissionId = await live.send("Friday is better.", { seenQuestionId: questionId });
    await live.until(({ sending }) => sending.kind, "ai-refused");
    expect(await live.act({ kind: "remove", submissionId })).toEqual(ACCEPTED);
    const answer = { kind: "answer-option", questionId, optionId: optionId("Sunday") } as const;
    expect(await live.act(answer)).toEqual(GONE);
    await live.restart();
    const { waiting, question, items } = await live.state();
    expect({ waiting, question }).toEqual({ waiting: [], question: null });
    const answers = items.filter(({ entry }) => entry.kind === "decision-answered");
    expect(answers.map(({ entry }) => entry)).toMatchObject([{ answer: { kind: "message" } }]);
  });

  it("Retry after a reply that asked makes no second question", async () => {
    let turnId = "";
    live = await liveChat("plan-check", {
      reply: async (request) => {
        turnId = (await live.state()).reply?.turnId ?? "";
        await live.asksWhichDay(request);
        throw new Error("The model broke.");
      },
    });
    await live.send("Where does my long ride go?");
    await asked();
    live.ai.reply = live.asksWhichDay;
    for (const start of [() => undefined, live.restart]) {
      await start();
      const state = await live.state();
      expect(questionsOf(state)).toHaveLength(1);
      expect(state).toMatchObject({ question: { answer: "open" }, waiting: [], stopped: null });
      expect(await live.act({ kind: "retry", turnId })).toEqual(GONE);
    }
    expect(live.ai.asked).toHaveLength(1);
  });

  it("a saved option continues after Delete history", async () => {
    live = await liveChat("option-saved", { llm: NO_AI });
    const { stopped } = await live.state();
    expect(stopped).toMatchObject({ messages: [], reason: "app-closed" });
    const erase = () =>
      required(live.coach.operations.deleteConversationHistory)({ scope: "everything" });
    expect(await erase()).toMatchObject({ status: "refused", reason: "reply-stopped" });
    live.ai.reply = refuses;
    await live.useKey("first-key");
    await live.act({ kind: "retry", turnId: stopped?.turnId ?? "" });
    await live.until(({ sending }) => sending.kind, "ai-refused");
    expect(await erase()).toMatchObject({ status: "refused", reason: "option-waiting" });
    live.ai.reply = steady;
    await live.act({ kind: "recheck-ai" });
    await expect.poll(() => live.ai.asked).toHaveLength(2);
    expect(live.ai.asked[1]).toContain("Saturday");
    expect(await live.quiet()).toMatchObject({ question: null, waiting: [], stopped: null });
    expect(await erase()).toMatchObject({ status: "deleted" });
    expect((await live.state()).items).toEqual([]);
  });
});

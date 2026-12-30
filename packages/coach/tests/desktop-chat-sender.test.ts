import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { ChatState } from "@enduragent/coach-contract";
import { acceptMessage } from "@enduragent/core";
import { createChatSender } from "../src/desktop-chat/sender.js";
import type { WorkoutCard } from "../src/desktop-chat/workout-card.js";
import { desktopChatPorts } from "./helpers/desktop-chat-ports.js";
import {
  fails,
  gate,
  hangs,
  hasNoCredit,
  liveChat,
  NO_AI,
  refuses,
  signsOut,
  steady,
  type LiveChat,
} from "./helpers/live-chat.js";
import { OLD_DESKTOP_HOMES } from "./helpers/old-desktop-homes.js";
import type { Reply } from "./helpers/record-old-desktop-home.js";

const TICK_MS = 15_000;
const RECHECK_MS = 30 * 60_000;
const CAP_USD = 2;

const textsOf = ({ waiting }: ChatState) =>
  waiting.map((item) => (item.kind === "message" ? item.text : item.kind));
const repliesOf = ({ items }: ChatState) =>
  items.flatMap(({ entry }) => (entry.kind === "turn" ? [entry.athleteText] : []));

describe("the sender, in the real coach process", () => {
  let live: LiveChat;
  afterEach(() => live.close());

  it("with the switch on a message saved with chat.act gets a reply", async () => {
    live = await liveChat("plan-check");
    await live.send("How was my week?");
    await live.asked(["How was my week?"]);
    const { items } = await live.quiet();
    expect(items.at(-1)?.entry).toMatchObject({
      kind: "turn",
      athleteText: "How was my week?",
      coachText: "Ride easy.",
    });
    expect(live.events.map(({ name }) => name).sort()).toEqual([
      "coach_reply_finished",
      "message_sent",
    ]);
  });

  it("waiting messages go in order after the reply", async () => {
    const first = gate();
    live = await liveChat("plan-check", { reply: () => first.opened.then(steady) });
    await live.send("One");
    await live.asked(["One"]);
    await live.send("Two");
    await live.send("Three");
    const state = await live.state();
    expect(state.reply?.messages).toEqual([{ messageId: "sent-1", text: "One", attachments: [] }]);
    expect(textsOf(state)).toEqual(["Two", "Three"]);
    first.open();
    await live.asked(["One", "Two\n\nThree"]);
    await live.quiet();
  });

  it("a waiting card never stops the sender, and with the switch on a saved / item goes as an ordinary message", async () => {
    live = await liveChat("waiting");
    await live.askedTimes(1);
    const state = await live.quiet();
    expect(live.ai.asked[0]).toContain("Here are two route ideas.");
    expect(live.ai.asked[0]).toContain("/status\n\nI can also ride on Friday.");
    expect(state).toMatchObject({ waiting: [], stopped: null, question: { answer: "open" } });
    expect(state.composer?.draft?.text).toBe("An unsent draft");
    expect(state.waitingCards.map(({ card }) => card)).toEqual([
      "missed-workout",
      "sync-problem",
      "morning-check",
      "question",
      "plan-change",
    ]);
  });

  it("waiting messages go with no window open", async () => {
    live = await liveChat("waiting", { llm: NO_AI });
    await live.waits(TICK_MS);
    expect(live.ai.asked).toEqual([]);
    await live.useKey("first-key");
    await live.askedTimes(1);
  });

  it.each(OLD_DESKTOP_HOMES)("every saved message reaches the engine: %s", async (name) => {
    live = await liveChat(name, { llm: NO_AI });
    const before = await live.state();
    const texts = [...(before.stopped?.messages.map(({ text }) => text) ?? []), ...textsOf(before)];
    await live.useKey("first-key");
    if (before.stopped !== null) {
      await live.act({ kind: "retry", turnId: before.stopped.turnId });
    }
    await live.send("Last");
    await expect.poll(() => live.ai.asked.join("\n"), { timeout: 4_000 }).toContain("Last");
    for (const text of texts) expect(live.ai.asked.join("\n")).toContain(text);
    expect(await live.quiet()).toMatchObject({ waiting: [], stopped: null });
  });

  describe("the daily limit", () => {
    const reached = async () => {
      live = await liveChat("plan-check");
      await live.send("One");
      await live.until((state) => repliesOf(state).includes("One"), true);
      await live.spendsMoreThan(CAP_USD);
      await live.send("Two");
      await live.waits(TICK_MS);
      expect(await live.state()).toMatchObject({
        sending: { kind: "spend-cap", capUsd: CAP_USD },
        reply: null,
        stopped: null,
      });
      expect(live.ai.asked).toEqual(["One"]);
    };

    it.each([
      ["the next day", () => live.nextDay()],
      [
        "a higher cap",
        () => live.coach.spendMeter.setDailySpendCap(50).then(() => live.waits(TICK_MS)),
      ],
      [
        "warn mode",
        () =>
          live.coach.spendMeter.setDailySpendCap(CAP_USD, "warn").then(() => live.waits(TICK_MS)),
      ],
    ])(
      "the limit in stop mode holds, and the next day, a higher cap or warn mode sends: %s",
      async (_name, change) => {
        await reached();
        await change();
        await live.asked(["One", "Two"]);
      },
    );

    it("the limit is checked before the claim, never inside a reply", async () => {
      const first = gate();
      live = await liveChat("plan-check", { reply: () => first.opened.then(steady) });
      await live.send("One");
      await live.asked(["One"]);
      await live.spendsMoreThan(CAP_USD);
      first.open();
      const state = await live.quiet();
      expect(repliesOf(state)).toContain("One");
      await live.send("Two");
      expect(textsOf(await live.state())).toEqual(["Two"]);
      expect(live.ai.asked).toEqual(["One"]);
    });
  });

  it("a reply that is cut off and starts again shows only the new text", async () => {
    const cutOff = gate();
    const finished = gate();
    let attempt = 0;
    live = await liveChat("plan-check", {
      reply: async ({ options }) => {
        attempt++;
        if (attempt === 1) {
          options.onTextDelta?.("Ride ea");
          await cutOff.opened;
          throw Object.assign(new Error("The connection went quiet."), { name: "TimeoutError" });
        }
        options.onTextDelta?.("Ride easy.");
        await finished.opened;
        return "Ride easy.";
      },
    });
    await live.send("One");
    await live.until((state) => state.reply?.text, "Ride ea");
    cutOff.open();
    await live.until((state) => state.reply?.text, "Ride easy.");
    finished.open();
    const state = await live.quiet();
    expect(state.stopped).toBeNull();
    expect(state.items.at(-1)?.entry).toMatchObject({ kind: "turn", coachText: "Ride easy." });
    expect(live.ai.asked).toEqual(["One", "One"]);
  });

  it("a limit that is reached after the claim puts the message back to waiting", async () => {
    const other = gate();
    live = await liveChat("plan-check");
    void live.invocations.invoke({ key: "desktop" }, () => other.opened);
    await live.send("One");
    const { reply } = await live.until((state) => state.reply?.activity, "thinking");
    await live.spendsMoreThan(CAP_USD);
    other.open();
    const state = await live.quiet();
    expect(state).toMatchObject({ stopped: null, sending: { kind: "spend-cap" } });
    expect(textsOf(state)).toEqual(["One"]);
    expect(live.ai.asked).toEqual([]);
    await live.nextDay();
    await live.asked(["One"]);
    expect((await live.quiet()).items.at(-1)?.entry).toMatchObject({ turnId: reply?.turnId });
  });

  describe("when the AI refuses", () => {
    const REFUSED = { kind: "ai-refused", failure: "auth", provider: "anthropic" } as const;
    const refused = async (reply = refuses, failure: "auth" | "billing" = "auth") => {
      live = await liveChat("plan-check", { reply });
      await live.send("One");
      await live.until(({ sending }) => sending, { ...REFUSED, failure });
      await live.asked(["One"]);
    };

    it("a refused key puts the turn back to waiting", async () => {
      await refused();
      const state = await live.state();
      expect(state).toMatchObject({ stopped: null, reply: null });
      expect(textsOf(state)).toEqual(["One"]);
      await live.waits(TICK_MS);
      expect(live.ai.asked).toEqual(["One"]);
      live.ai.reply = steady;
      await live.useKey("second-key");
      await live.asked(["One", "One"]);
      expect(repliesOf(await live.quiet())).toContain("One");
    });

    it.each<[string, () => Promise<unknown>, Reply, "auth" | "billing"]>([
      [
        "a message that the AI refused goes after recheck-ai when only the credit changed",
        () => live.act({ kind: "recheck-ai" }),
        hasNoCredit,
        "billing",
      ],
      [
        "with no window and no change in the app it goes after 30 minutes",
        () => live.waits(RECHECK_MS),
        hasNoCredit,
        "billing",
      ],
      [
        "it goes at the next start, and after a sign-in with the same account: start",
        () => live.restart(),
        refuses,
        "auth",
      ],
      [
        "it goes at the next start, and after a sign-in with the same account: sign-in",
        () => live.useKey("recorded-key"),
        refuses,
        "auth",
      ],
    ])("%s", async (_name, change, reply, failure) => {
      await refused(reply, failure);
      live.ai.reply = steady;
      await change();
      await live.asked(["One", "One"]);
      expect(await live.quiet()).toMatchObject({ waiting: [], sending: { kind: "ready" } });
    });

    it("a recheck while the AI still refuses makes one try and waits again, and a recheck that is refused again records no new usage event", async () => {
      await refused();
      const before = [...live.events];
      expect(await live.act({ kind: "recheck-ai" })).toEqual({ status: "accepted" });
      await live.asked(["One", "One"]);
      await live.until(({ sending }) => sending, REFUSED);
      await live.waits(TICK_MS);
      expect(live.ai.asked).toEqual(["One", "One"]);
      expect(live.events).toEqual(before);
    });

    it("a Retry that the AI refuses keeps its turn id and goes again by itself", async () => {
      live = await liveChat("plan-check", { reply: fails });
      await live.send("One");
      await live.until(({ stopped }) => stopped?.reason, "unknown");
      const { stopped } = await live.state();
      const turnId = stopped?.turnId ?? "";
      live.ai.reply = refuses;
      expect(await live.act({ kind: "retry", turnId })).toEqual({ status: "accepted" });
      await live.until(({ sending }) => sending, REFUSED);
      expect(await live.state()).toMatchObject({ stopped: null });
      live.ai.reply = steady;
      await live.useKey("second-key");
      await live.asked(["One", "One", "One"]);
      const { items } = await live.quiet();
      expect(items.at(-1)?.entry).toMatchObject({ kind: "turn", turnId });
    });
  });

  it("a recheck does not start a stopped reply", async () => {
    live = await liveChat("plan-check", { reply: fails });
    await live.send("One");
    await live.until(({ stopped }) => stopped?.reason, "unknown");
    await live.send("Two");
    live.ai.reply = steady;
    await live.act({ kind: "recheck-ai" });
    await live.waits(RECHECK_MS);
    const state = await live.state();
    expect(state.stopped?.messages).toMatchObject([{ text: "One" }]);
    expect(textsOf(state)).toEqual(["Two"]);
    expect(live.ai.asked).toEqual(["One"]);
  });

  it("a reply whose sign-in ended waits for Retry, also after the athlete signed in again", async () => {
    live = await liveChat("plan-check", { reply: signsOut });
    await live.send("One");
    await live.until(({ stopped }) => stopped?.reason, "subscription-signed-out");
    live.ai.reply = steady;
    await live.useKey("recorded-key");
    await live.waits(RECHECK_MS);
    const { stopped } = await live.state();
    expect(stopped).toMatchObject({ messages: [{ text: "One" }] });
    expect(live.ai.asked).toEqual(["One"]);
    await live.act({ kind: "retry", turnId: stopped?.turnId ?? "" });
    await live.asked(["One", "One"]);
    expect(repliesOf(await live.quiet())).toContain("One");
  });

  it("a failed reply that was discarded lets the queue go on", async () => {
    live = await liveChat("plan-check", { reply: fails });
    await live.send("One");
    await live.until(({ stopped }) => stopped?.reason, "unknown");
    await live.send("Two");
    live.ai.reply = steady;
    const turnId = (await live.state()).stopped?.turnId ?? "";
    expect(await live.act({ kind: "discard", turnId })).toEqual({ status: "accepted" });
    await live.asked(["One", "Two"]);
    expect(repliesOf(await live.quiet())).not.toContain("One");
  });

  it("a failed Stop can be pressed again, and a stopped reply waits for Retry", async () => {
    const other = gate();
    live = await liveChat("plan-check", { reply: hangs });
    void live.invocations.invoke({ key: "desktop" }, () => other.opened);
    await live.send("One");
    const turnId = (await live.until(({ reply }) => reply?.stopError, false)).reply?.turnId ?? "";
    expect(await live.act({ kind: "stop", turnId })).toEqual({
      status: "refused",
      reason: "stop-failed",
    });
    expect((await live.state()).reply).toMatchObject({ turnId, stopError: true });
    other.open();
    await live.asked(["One"]);
    const stop = () => live.act({ kind: "stop", turnId });
    expect(await Promise.all([stop(), stop()])).toEqual([
      { status: "accepted" },
      { status: "accepted" },
    ]);
    expect(await live.quiet()).toMatchObject({ stopped: { turnId, reason: "stopped" } });
    expect(await live.act({ kind: "stop", turnId })).toEqual({ status: "refused", reason: "gone" });
  });

  it("a Stop that fails says so, also when the same turn was stopped before", async () => {
    live = await liveChat("plan-check", { reply: hangs });
    await live.send("One");
    await live.asked(["One"]);
    const turnId = (await live.state()).reply?.turnId ?? "";
    const stop = () => live.act({ kind: "stop", turnId });
    expect(await stop()).toEqual({ status: "accepted" });
    await live.quiet();
    const other = gate();
    void live.invocations.invoke({ key: "desktop" }, () => other.opened);
    await live.act({ kind: "retry", turnId });
    await live.until(({ reply }) => reply?.turnId, turnId);
    expect(await stop()).toEqual({ status: "refused", reason: "stop-failed" });
    other.open();
    await live.asked(["One", "One"]);
    expect(await stop()).toEqual({ status: "accepted" });
    await live.quiet();
  });

  it("a reply that the athlete stopped is still called stopped after a restart", async () => {
    live = await liveChat("plan-check", { reply: hangs });
    await live.send("One");
    await live.asked(["One"]);
    const turnId = (await live.state()).reply?.turnId ?? "";
    await live.act({ kind: "stop", turnId });
    expect((await live.quiet()).stopped).toMatchObject({ turnId, reason: "stopped" });
    await live.restart();
    expect((await live.state()).stopped).toMatchObject({ turnId, reason: "stopped" });
  });

  it("an app that closes during a Retry does not repeat how the first try ended", async () => {
    live = await liveChat("plan-check", { reply: fails });
    await live.send("One");
    await live.until(({ stopped }) => stopped?.reason, "unknown");
    const turnId = (await live.state()).stopped?.turnId ?? "";
    live.ai.reply = hangs;
    await live.act({ kind: "retry", turnId });
    await live.until(({ reply }) => reply?.turnId, turnId);
    const reopen = await live.crash();
    await reopen();
    expect((await live.state()).stopped).toMatchObject({ turnId, reason: "app-closed" });
  });

  it("waiting messages go in order, once, after a restart and a lost answer", async () => {
    const submissionId = randomUUID();
    live = await liveChat("plan-check", { reply: hangs });
    await live.send("One", { submissionId });
    await live.asked(["One"]);
    await live.send("Two");
    const reopen = await live.crash();
    live.ai.reply = steady;
    await reopen();
    const state = await live.state();
    expect(state.stopped).toMatchObject({ reason: "app-closed", messages: [{ text: "One" }] });
    await live.send("One", { submissionId });
    expect(textsOf(await live.state())).toEqual(["Two"]);
    expect(live.ai.asked).toEqual(["One"]);
    await live.act({ kind: "retry", turnId: state.stopped?.turnId ?? "" });
    await live.asked(["One", "One", "Two"]);
    await live.quiet();
    await live.send("One", { submissionId });
    await live.restart();
    await live.send("One", { submissionId });
    await live.waits(TICK_MS);
    expect(live.ai.asked).toEqual(["One", "One", "Two"]);
  });
});

describe("a message that the sender is about to claim", () => {
  it.each(["the app quits", "the coach process stops taking work"])(
    "keeps waiting when %s",
    async (why) => {
      const h = await desktopChatPorts();
      const [reading, read] = [gate(), gate()];
      const attachments = async () => {
        reading.open();
        await read.opened;
        return [];
      };
      const ports = { ...h.ports, attachments };
      const sender = createChatSender(() => ports, {} as WorkoutCard);
      const close = sender.open((error) => h.failures.push(error));
      const message = { submissionId: "one", text: "One", attachmentIds: [] };
      sender.save((record) => acceptMessage(record, { ...message, answersQuestionId: null }));
      await reading.opened;
      if (why === "the app quits") close();
      else ports.invocations.closeAdmission();
      read.open();
      await sender.hold(async () => undefined);
      expect(sender.running()).toBeNull();
      expect(h.now.queue.claim).toBeUndefined();
      expect(h.now.queue.items).toHaveLength(1);
      expect(h.failures).toEqual([]);
      close();
      await h.close();
    },
  );
});

import { afterEach, describe, expect, it } from "vitest";
import type { ChatState } from "@enduragent/coach-contract";
import {
  fails,
  gate,
  hangs,
  liveChat,
  NO_AI,
  refuses,
  steady,
  type LiveChat,
} from "./helpers/live-chat.js";

const ACCEPTED = { status: "accepted" };
const GONE = { status: "refused", reason: "gone" };
const textsOf = ({ waiting }: ChatState) =>
  waiting.map((item) => (item.kind === "message" ? item.text : item.kind));

describe("the actions of the window, in the real coach process", () => {
  let live: LiveChat;
  afterEach(() => live.close());

  const remove = (submissionId: string) => live.act({ kind: "remove", submissionId });

  it("remove takes a message out of the queue before it goes", async () => {
    const first = gate();
    live = await liveChat("plan-check", { reply: () => first.opened.then(steady) });
    await live.send("One");
    await live.asked(["One"]);
    const two = await live.send("Two");
    await live.send("Three");
    expect(await remove(two)).toEqual(ACCEPTED);
    expect(await remove(two)).toEqual(ACCEPTED);
    expect(textsOf(await live.state())).toEqual(["Three"]);
    first.open();
    await live.asked(["One", "Three"]);
    await live.quiet();
  });

  it("remove takes out a message that the AI refused, and the others keep waiting", async () => {
    live = await liveChat("plan-check", { llm: NO_AI, reply: refuses });
    const one = await live.send("One");
    await live.send("Two");
    await live.useKey("first-key");
    await live.until(({ sending }) => sending.kind, "ai-refused");
    expect(await remove(one)).toEqual(ACCEPTED);
    expect(textsOf(await live.state())).toEqual(["Two"]);
    live.ai.reply = steady;
    await live.act({ kind: "recheck-ai" });
    await live.asked(["One\n\nTwo", "Two"]);
    await live.quiet();
  });

  it("remove names the submission id, and for an id that never arrived it is accepted and the id is remembered", async () => {
    live = await liveChat("plan-check");
    expect(await remove("lost-1")).toEqual(ACCEPTED);
    await live.send("Lost", { submissionId: "lost-1" });
    await live.restart();
    await live.send("Lost", { submissionId: "lost-1" });
    expect(await live.state()).toMatchObject({ waiting: [], reply: null });
    expect(live.ai.asked).toEqual([]);
  });

  it("remove of a message whose reply started is refused as gone", async () => {
    live = await liveChat("plan-check", { reply: hangs });
    const one = await live.send("One");
    await live.asked(["One"]);
    expect(await remove(one)).toEqual(GONE);
    const { reply } = await live.state();
    await live.act({ kind: "stop", turnId: reply?.turnId ?? "" });
    await live.quiet();
    expect(await remove(one)).toEqual(GONE);
    live.ai.reply = steady;
    await live.act({ kind: "retry", turnId: reply?.turnId ?? "" });
    await live.asked(["One", "One"]);
    await live.quiet();
    expect(await remove(one)).toEqual(GONE);
  });

  it("recheck-ai is accepted with no hold and changes nothing", async () => {
    live = await liveChat("plan-check");
    const before = await live.state();
    expect(await live.act({ kind: "recheck-ai" })).toEqual(ACCEPTED);
    expect(await live.state()).toEqual(before);
    expect(live.ai.asked).toEqual([]);
  });

  it("Retry and Discard act on the stopped reply only, and only once", async () => {
    live = await liveChat("plan-check", { reply: fails });
    expect(await live.act({ kind: "retry", turnId: "turn-0" })).toEqual(GONE);
    await live.send("One");
    await live.until(({ stopped }) => stopped?.reason, "unknown");
    const turnId = (await live.state()).stopped?.turnId ?? "";
    const answers = await Promise.all([
      live.act({ kind: "discard", turnId }),
      live.act({ kind: "retry", turnId }),
      live.act({ kind: "discard", turnId }),
    ]);
    expect(answers).toEqual([ACCEPTED, GONE, GONE]);
    await live.waits(15_000);
    expect(live.ai.asked).toEqual(["One"]);
  });

  it("without an AI a message waits, Retry is refused, and Remove and Discard work", async () => {
    live = await liveChat("reply-running", { llm: NO_AI });
    const { stopped, waiting } = await live.state();
    const turnId = stopped?.turnId ?? "";
    expect(await live.act({ kind: "retry", turnId })).toEqual({
      status: "refused",
      reason: "no-ai",
    });
    expect(await live.act({ kind: "discard", turnId })).toEqual(ACCEPTED);
    const [left] = waiting;
    expect(await remove(left?.kind === "message" ? left.submissionId : "")).toEqual(ACCEPTED);
    expect(await live.state()).toMatchObject({
      waiting: [],
      stopped: null,
      sending: { kind: "no-ai" },
    });
  });
});

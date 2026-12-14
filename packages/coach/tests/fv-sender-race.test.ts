// I-S1: "a message accepted by chat.act is never lost when the next reply starts".
// sender.ts startNext reads the queue, awaits the spend limit and the attachments, then writes
// `update(() => next)`: a whole-record overwrite from the copy it read. That is only safe if every
// queue write that can happen while no reply runs goes through sender.hold. This test drives the
// REAL createChatSender + createChatActions on the fake ports of the repo's own tests and lets
// fast-check's scheduler pick every order of the awaited promises.
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { acceptMessage, type ChatQueueRecord } from "@enduragent/core";
import { createChatActions } from "../src/desktop-chat/actions.js";
import { createChatSender } from "../src/desktop-chat/sender.js";
import type { WorkoutCard } from "../src/desktop-chat/workout-card.js";
import { desktopChatPorts, type DesktopChatPortsHarness } from "./helpers/desktop-chat-ports.js";

const RUNS = Number(process.env.FV_RUNS ?? 150);
const send = (submissionId: string) => ({
  kind: "send" as const,
  submissionId,
  text: submissionId,
  attachmentIds: [],
  seenQuestionId: null,
});
const sids = (record: ChatQueueRecord) => record.items.map(({ submissionId }) => submissionId);

describe("fv: the sender never loses an accepted message", () => {
  const open: DesktopChatPortsHarness[] = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map((h) => h.close()));
  });

  it("I-S1: sends racing the start of the next reply all stay in the queue", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.integer({ min: 1, max: 3 }), async (s, extra) => {
        const h = await desktopChatPorts();
        open.push(h);
        const { ports, now } = h;
        now.queue = acceptMessage(now.queue, {
          submissionId: "s0",
          text: "s0",
          attachmentIds: [],
          answersQuestionId: null,
        });
        const neverEnds = new Promise<never>(() => undefined);
        const bundle = ports.bundle() as unknown as {
          engine: Record<string, unknown>;
          spendMeter: { getSpendSummary: () => Promise<unknown> };
        };
        bundle.engine.resumeChatQueue = () => neverEnds;
        const spend = bundle.spendMeter.getSpendSummary;
        bundle.spendMeter.getSpendSummary = () => s.schedule(spend(), "spend");
        const attachments = ports.attachments;
        const scheduled = {
          ...ports,
          attachments: (id: string) => s.schedule(attachments(id), `attachments ${id}`),
        };
        const failures: unknown[] = [];
        const sender = createChatSender(() => scheduled, {} as WorkoutCard);
        const act = createChatActions(scheduled, sender, {} as WorkoutCard, (e) =>
          failures.push(e),
        );
        const sent = Array.from({ length: extra }, (_, n) => `s${n + 1}`);
        const results: Promise<unknown>[] = [];
        s.schedule(Promise.resolve("wake")).then(() => sender.wake());
        for (const sid of sent) {
          s.schedule(Promise.resolve(`send ${sid}`)).then(() => {
            results.push(act({ chatId: "desktop", actionId: sid, action: send(sid) }));
          });
        }
        await s.waitFor(
          (async () => {
            while (results.length < sent.length) await new Promise((r) => setTimeout(r, 0));
            await Promise.all(results);
          })(),
        );
        await s.waitAll();
        expect(await Promise.all(results)).toEqual(sent.map(() => ({ status: "accepted" })));
        expect(failures).toEqual([]);
        const inQueue = sids(now.queue);
        for (const sid of ["s0", ...sent]) expect(inQueue).toContain(sid);
        expect(sender.running()?.messages[0]?.messageId).toBe("s0");
      }),
      { numRuns: RUNS },
    );
  }, 600_000);
});

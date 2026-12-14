// Model-based property test of the desktop Chat queue.
// Drives the REAL ChatQueueStore (temp folder, real file writes and schema checks) with the
// REAL record functions, in the order and under the guards that packages/coach/src/desktop-chat
// (actions.ts, sender.ts, start.ts) and packages/engine/src/chat-queue-runner.ts use them.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  acceptMessage,
  addOption,
  claimedItems,
  claimNext,
  isAccepted,
  removeMessage,
  waitAgain,
  waitingItems,
  withoutClaim,
  withoutHold,
  withoutItem,
  type ChatQueueRecord,
} from "../src/agent/chat-queue-record.js";
import { ChatQueueStore } from "../src/agent/chat-queue-store.js";

const CHAT = "desktop";
const REFUSED = {
  kind: "ai-failed",
  errorKind: "billing",
  provider: "anthropic",
  access: "key-1",
} as const;
const SIDS = ["s1", "s2", "s3", "s4"] as const;
const QUESTIONS = ["q1", "q2"] as const;
const RUNS = Number(process.env.FV_RUNS ?? 300);

type Fate = "live" | "replied" | "removed" | "discarded";
type Command =
  | { readonly kind: "send"; readonly sid: string }
  | { readonly kind: "remove"; readonly sid: string }
  | { readonly kind: "option"; readonly q: string }
  | { readonly kind: "start-option"; readonly q: string }
  | { readonly kind: "skip"; readonly q: string }
  | { readonly kind: "claim" }
  | { readonly kind: "complete" }
  | { readonly kind: "stop" }
  | { readonly kind: "refuse" }
  | { readonly kind: "retry" }
  | { readonly kind: "discard" }
  | { readonly kind: "recheck" };

const command: fc.Arbitrary<Command> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...SIDS).map((sid) => ({ kind: "send", sid }) as const) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(...SIDS).map((sid) => ({ kind: "remove", sid }) as const),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom(...QUESTIONS).map((q) => ({ kind: "option", q }) as const),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom(...QUESTIONS).map((q) => ({ kind: "start-option", q }) as const),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom(...QUESTIONS).map((q) => ({ kind: "skip", q }) as const),
  },
  {
    weight: 6,
    arbitrary: fc.constantFrom<Command>(
      { kind: "claim" },
      { kind: "complete" },
      { kind: "stop" },
      { kind: "refuse" },
      { kind: "retry" },
      { kind: "discard" },
      { kind: "recheck" },
    ),
  },
);

interface Model {
  readonly fate: Map<string, Fate>;
  readonly acceptedOrder: string[];
  readonly repliedOrder: string[];
  readonly questions: Map<string, "open" | "answered" | "skipped">;
  turn: number;
}

function check(record: ChatQueueRecord, model: Model): void {
  // I-Q2: an option (Coach Question answer by click) is never batched with other messages.
  const claimed = claimedItems(record);
  if (claimed.some(({ kind }) => kind === "option")) expect(claimed).toHaveLength(1);
  // I-Q3: every accepted, not yet ended message is in the file exactly once; ended ones never come back.
  const ids = record.items.filter(({ kind }) => kind !== "option").map((i) => i.submissionId);
  for (const [sid, fate] of model.fate) {
    const count = ids.filter((id) => id === sid).length;
    expect({ sid, fate, count }).toEqual({ sid, fate, count: fate === "live" ? 1 : 0 });
  }
  // I-Q4: replies go in the order the messages were accepted (subsequence of acceptance order).
  const order = model.acceptedOrder.filter((sid) => model.repliedOrder.includes(sid));
  expect(model.repliedOrder).toEqual(order);
}

function run(commands: readonly Command[]): void {
  const root = mkdtempSync(join(tmpdir(), "fv-chat-queue-"));
  try {
    const store = new ChatQueueStore(root);
    const update = (change: (record: ChatQueueRecord) => ChatQueueRecord) =>
      store.update(CHAT, change);
    const model: Model = {
      fate: new Map(),
      acceptedOrder: [],
      repliedOrder: [],
      questions: new Map(QUESTIONS.map((q) => [q, "open"])),
      turn: 0,
    };
    for (const step of commands) {
      const record = store.read(CHAT);
      const claim = record.claim;
      switch (step.kind) {
        case "send": {
          // actions.ts send: isAccepted → ACCEPTED, else save(acceptMessage)
          if (isAccepted(record, step.sid)) break;
          update((current) =>
            acceptMessage(current, {
              submissionId: step.sid,
              text: step.sid,
              attachmentIds: [],
              answersQuestionId: null,
            }),
          );
          if (!model.fate.has(step.sid)) {
            model.fate.set(step.sid, "live");
            model.acceptedOrder.push(step.sid);
          }
          break;
        }
        case "remove": {
          // actions.ts remove: removeMessage(...) === null → GONE
          const active =
            claim !== undefined &&
            claim.status !== "waiting" &&
            claimedItems(record).some(({ submissionId }) => submissionId === step.sid);
          const result = removeMessage(record, step.sid);
          // I-Q5: a message that is part of a running or stopped reply cannot be removed.
          if (active) expect(result).toBeNull();
          if (result === null) break;
          update((current) => removeMessage(current, step.sid) ?? current);
          if (model.fate.get(step.sid) === "live") model.fate.set(step.sid, "removed");
          break;
        }
        case "option": {
          // actions.ts answerOption: answerOf(record, q) present → no-op; decision must be unanswered
          if (record.items.some(({ answersQuestionId }) => answersQuestionId === step.q)) break;
          if (model.questions.get(step.q) !== "open") break;
          update((current) =>
            addOption(current, { questionId: step.q, optionId: "o1", text: "Yes" }),
          );
          break;
        }
        case "start-option": {
          // start.ts: an answered question with a pending continuation from the old version
          if (record.items.some(({ answersQuestionId }) => answersQuestionId === step.q)) break;
          if (model.questions.get(step.q) !== "open") break;
          model.turn += 1;
          const continuation = `c${model.turn}`;
          update((current) =>
            addOption(current, { questionId: step.q, optionId: "o1", text: "Yes" }, continuation),
          );
          break;
        }
        case "skip": {
          // actions.ts skip: removes only a waiting option of that question
          const given = record.items.find(({ answersQuestionId }) => answersQuestionId === step.q);
          const waits = given?.kind === "option" && waitingItems(record).includes(given);
          if (waits) update((current) => withoutItem(current, given.submissionId));
          if (waits || (given === undefined && model.questions.get(step.q) === "open"))
            model.questions.set(step.q, "skipped");
          break;
        }
        case "claim": {
          // sender.ts startNext: items, no stopped claim, no running claim (reply === null), no hold
          if (record.items.length === 0 || claim?.status === "retry-required") break;
          if (claim?.status === "claimed" || record.hold !== undefined) break;
          model.turn += 1;
          update((current) => claimNext(current, `t${model.turn}`));
          break;
        }
        case "complete": {
          // engine reconcile: the turn was stored → ChatQueueStore.complete
          if (claim?.status !== "claimed") break;
          for (const item of claimedItems(record)) {
            if (item.kind === "option") {
              model.questions.set(item.answersQuestionId ?? "", "answered");
              continue;
            }
            expect(model.fate.get(item.submissionId)).toBe("live");
            model.fate.set(item.submissionId, "replied");
            model.repliedOrder.push(item.submissionId);
          }
          store.complete(CHAT, claim.claimId);
          break;
        }
        case "stop": {
          if (claim?.status !== "claimed") break;
          store.requireRetry(CHAT, claim.claimId);
          break;
        }
        case "refuse": {
          // sender.ts enginePort.refused
          if (claim?.status !== "claimed") break;
          update((current) => waitAgain(current, REFUSED));
          break;
        }
        case "retry": {
          if (claim?.status !== "retry-required") break;
          update((current) => waitAgain(current));
          break;
        }
        case "discard": {
          if (claim?.status !== "retry-required") break;
          for (const item of claimedItems(record)) {
            if (item.kind === "option") continue;
            model.fate.set(item.submissionId, "discarded");
          }
          update(withoutClaim);
          break;
        }
        case "recheck": {
          update(withoutHold);
          break;
        }
      }
      check(store.read(CHAT), model);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("fv: the desktop Chat queue keeps its implicit rules in every order of actions", () => {
  it("I-Q1..I-Q5 hold for random action sequences on the real store", () => {
    fc.assert(
      fc.property(fc.array(command, { minLength: 1, maxLength: 40 }), (commands) => {
        run(commands);
      }),
      {
        numRuns: RUNS,
        seed: process.env.FV_SEED === undefined ? undefined : Number(process.env.FV_SEED),
      },
    );
  }, 600_000);
});

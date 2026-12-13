import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const LIMIT = 1_500;

const LINES_BEFORE: Readonly<Record<string, number>> = {
  "packages/coach-contract/src/desktop-chat.ts": 0,
  "packages/coach-contract/src/chat-rpc.ts": 0,
  "packages/coach-contract/src/rpc.ts": 1_940,
  "packages/coach-contract/src/index.ts": 42,
  "packages/coach-client/src/client.ts": 732,
  "packages/coach-client/src/call-timeouts.ts": 85,
  "packages/coach/src/desktop-chat/feed.ts": 0,
  "packages/coach/src/desktop-chat/state.ts": 0,
  "packages/coach/src/desktop-chat/plan.ts": 0,
  "packages/coach/src/desktop-chat/waiting.ts": 0,
  "packages/coach/src/desktop-chat/sender.ts": 0,
  "packages/coach/src/desktop-chat/actions.ts": 0,
  "packages/coach/src/desktop-chat/start.ts": 0,
  "packages/coach/src/desktop-chat/wire.ts": 0,
  "packages/coach/src/desktop-chat/ports.ts": 0,
  "packages/coach/src/desktop-chat/engine-ports.ts": 0,
  "packages/coach/src/desktop-chat/new-chat-switch.ts": 0,
  "packages/coach/src/daemon/chat-rpc.ts": 0,
  "packages/coach/src/daemon/rpc-server.ts": 2_038,
  "packages/coach/src/composition.ts": 1_701,
  "packages/coach/src/serve.ts": 224,
  "packages/coach/src/local-runner.ts": 165,
  "packages/coach/src/runtime-bundle.ts": 178,
  "packages/coach/src/attachment-composer-operations.ts": 290,
  "packages/coach/src/coach-timeline/wiring.ts": 322,
  "packages/coach/src/coach-timeline/delete-history.ts": 200,
  "packages/coach/src/coach-timeline/sqlite-conversation-store.ts": 418,
  "packages/core/src/agent/chat-queue-store.ts": 606,
  "packages/core/src/agent/chat-queue-record.ts": 0,
  "packages/engine/src/index.ts": 763,
  "packages/engine/src/chat-queue-runner.ts": 0,
  "packages/engine/src/agent/coach-agent.ts": 1_996,
  "packages/engine/src/agent/coach-tool-assembly.ts": 0,
  "packages/engine/src/agent/coach-decisions.ts": 0,
  "packages/engine/src/agent/coach-decision-tool.ts": 128,
};

const ADR_0096_ALLOWANCES = [
  {
    file: "packages/coach-contract/src/desktop-chat.ts",
    lines: 115,
    reason:
      "ADR-0096: the workout card. Its view, from PowerUnitSchema to WorkoutCardView (105), its two number limits, Seconds and Amount (2), and the action of its buttons (8)",
  },
  {
    file: "packages/coach/src/desktop-chat/ports.ts",
    lines: 16,
    reason:
      "ADR-0096: the workout set gets its card, its calendar client and its account (14), and the reply gets its own Plan Change check (2)",
  },
  {
    file: "packages/coach/src/composition.ts",
    lines: 12,
    reason:
      "ADR-0096: the card, the calendar client and the account of the workout set (3), the Plan Change check of the running reply (8), and the ports of both for the engine (1)",
  },
  {
    file: "packages/coach/src/desktop-chat/engine-ports.ts",
    lines: 13,
    reason: "ADR-0096: it only joins the engine ports of the workout set and the Plan Change check",
  },
  {
    file: "packages/engine/src/agent/coach-tool-assembly.ts",
    lines: 67,
    reason:
      "ADR-0096: one tool set for each mode, with the review card. The move itself added 42 lines and counts",
  },
  {
    file: "packages/engine/src/agent/coach-agent.ts",
    lines: 10,
    reason:
      "ADR-0096: the rules of the mode, and the stop signal and budget of the reply for tools",
  },
  {
    file: "packages/engine/src/index.ts",
    lines: 5,
    reason: "ADR-0096: the exported types of the mode and of the Plan Change check in a reply",
  },
];

const CHECK = "the Plan Change check, which is ADR-0096 work";
const LIST = "Calendar and the Plan pages use plan.list too, not only the new Chat";
const READ = "Of plan_change.read, the 14 lines in the listed files count";

const NOT_COUNTED_IN_PART_E: Readonly<
  Record<string, { readonly reason: string; readonly movedHere?: number }>
> = {
  "packages/coach/src/desktop-chat/plan-change-in-reply.ts": { reason: CHECK },
  "packages/coach/src/plan-change-preview.ts": { reason: CHECK },
  "packages/coach/src/plan-change-operations.ts": { reason: CHECK },
  "packages/coach/src/plan-change-translator.ts": { reason: CHECK },
  "packages/engine/src/intent-translation.ts": { reason: CHECK },
  "packages/engine/src/agent/plan-change-request-tool.ts": { reason: CHECK },
  "packages/engine/src/agent/coach-tool-sets.ts": { reason: CHECK },
  "packages/engine/src/agent/workout-reply.ts": { reason: CHECK },
  "packages/coach-contract/src/planning-read.ts": {
    reason: `The types of plan.list. ${LIST}. ${READ}`,
    movedHere: 33,
  },
  "packages/coach/src/plan-change-read.ts": {
    reason: `The short form of plan.list. ${LIST}. ${READ}`,
    movedHere: 50,
  },
  "packages/coach/src/daemon/plan-library-rpc.ts": {
    reason: `The requests of the Plan. ${LIST}. ${READ}`,
    movedHere: 9,
  },
  "packages/coach/src/plan-library-operations.ts": { reason: `It answers plan.list. ${LIST}` },
  "packages/coach/src/plan-change-undo.ts": { reason: `Undo in plan.list. ${LIST}` },
  "packages/coach/src/plan-change-receipts.ts": { reason: `The receipts in plan.list. ${LIST}` },
  "packages/coach/src/plan-change-kept-edits.ts": {
    reason: `The kept edits in plan.list. ${LIST}`,
  },
  "packages/coach/src/plan-creation-composition.ts": {
    reason: "It only passes on which form plan.list has",
  },
  "packages/coach/src/plan-creation-operations.ts": {
    reason: "It only passes on which form plan.list has",
  },
};

const MOVED_OUT_OF_THE_COUNT = Object.values(NOT_COUNTED_IN_PART_E).reduce(
  (sum, { movedHere = 0 }) => sum + movedHere,
  0,
);

function linesOf(file: string): number {
  const path = join(ROOT, file);
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").length - 1 : 0;
}

function growthOf(lines: (file: string) => number): number {
  const allowed = ADR_0096_ALLOWANCES.reduce((sum, allowance) => sum + allowance.lines, 0);
  return Object.entries(LINES_BEFORE).reduce(
    (sum, [file, before]) => sum + lines(file) - before,
    MOVED_OUT_OF_THE_COUNT - allowed,
  );
}

const fits = (growth: number): boolean => growth <= LIMIT;

describe("the size of the new Chat in the coach process", () => {
  it("the coach process grew by at most 1,500 lines, and one line more fails", () => {
    const growth = growthOf(linesOf);
    expect(fits(growth), `The coach process grew by ${growth} of ${LIMIT} lines.`).toBe(true);

    const spare = LIMIT - growth;
    const withMore = (more: number) =>
      growthOf((file) => linesOf(file) + (file.endsWith("/feed.ts") ? more : 0));
    expect(fits(withMore(spare))).toBe(true);
    expect(fits(withMore(spare + 1))).toBe(false);
  });

  it("gives an allowance only to a listed file", () => {
    for (const { file } of ADR_0096_ALLOWANCES) expect(LINES_BEFORE).toHaveProperty([file]);
  });

  it("still counts the lines that moved to a file that it does not count", () => {
    expect(MOVED_OUT_OF_THE_COUNT).toBe(92);
    for (const file of Object.keys(NOT_COUNTED_IN_PART_E)) {
      expect(LINES_BEFORE).not.toHaveProperty([file]);
      expect(linesOf(file), file).toBeGreaterThan(0);
    }
  });
});

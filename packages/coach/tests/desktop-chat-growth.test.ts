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

function linesOf(file: string): number {
  const path = join(ROOT, file);
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").length - 1 : 0;
}

function growthOf(lines: (file: string) => number): number {
  const allowed = ADR_0096_ALLOWANCES.reduce((sum, allowance) => sum + allowance.lines, 0);
  return Object.entries(LINES_BEFORE).reduce(
    (sum, [file, before]) => sum + lines(file) - before,
    -allowed,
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
});

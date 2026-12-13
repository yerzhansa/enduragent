import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, "../../../..");
const CHAT = "packages/coach/src/desktop-chat";
const TIMELINE = "packages/coach/src/coach-timeline";
const QUEUE = "packages/core/src/agent";
const ENGINE = "packages/engine/src";

interface Fact {
  readonly file: string;
  readonly code: string;
  readonly rules: readonly string[];
  readonly sha: string;
}

const FACTS: readonly Fact[] = [
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.hold",
    rules: ["one-reply-at-a-time"],
    sha: "35e077cdf8ed",
  },
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.closeClaim",
    rules: ["close-stored-turns", "quit-means-stopped"],
    sha: "55b5c4c9955a",
  },
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.settled",
    rules: ["close-stored-turns", "quit-means-stopped"],
    sha: "418e89c95953",
  },
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.answerQuestion",
    rules: ["only-the-answer-closes", "first-answer-counts"],
    sha: "300bfecfbf87",
  },
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.run",
    rules: ["one-reply-at-a-time", "close-stored-turns"],
    sha: "3687ad952be7",
  },
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.startNext",
    rules: [
      "one-reply-at-a-time",
      "stopped-holds-the-queue",
      "cards-never-block",
      "read-the-limit-again",
    ],
    sha: "9d1df7af8428",
  },
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.wake",
    rules: ["coach-process-sends"],
    sha: "5a2f98a5aae5",
  },
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.recheck",
    rules: ["check-the-ai-again"],
    sha: "dad448827e63",
  },
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.turnEnded",
    rules: ["post-before-close", "leaving-posts-the-card"],
    sha: "0f3d91384231",
  },
  {
    file: `${CHAT}/sender.ts`,
    code: "createChatSender.open",
    rules: ["coach-process-sends", "check-the-ai-again", "read-the-limit-again"],
    sha: "b8299f071eaf",
  },
  {
    file: `${CHAT}/actions.ts`,
    code: "createChatActions.save",
    rules: ["leaving-posts-the-card"],
    sha: "d4f438e33161",
  },
  {
    file: `${CHAT}/actions.ts`,
    code: "createChatActions.send",
    rules: [
      "accept-once",
      "removed-stays-removed",
      "answer-names-the-question",
      "answer-names-which-question",
    ],
    sha: "314cd0202470",
  },
  {
    file: `${CHAT}/actions.ts`,
    code: "createChatActions.answerOption",
    rules: ["first-answer-counts"],
    sha: "bf1fb20bd7b9",
  },
  {
    file: `${CHAT}/actions.ts`,
    code: "createChatActions.skip",
    rules: ["waiting-option-can-go", "first-answer-counts"],
    sha: "efccb9ea6f9c",
  },
  {
    file: `${CHAT}/actions.ts`,
    code: "createChatActions.retry",
    rules: ["stopped-waits-for-retry"],
    sha: "cee91fcd2e8d",
  },
  {
    file: `${CHAT}/actions.ts`,
    code: "createChatActions.discard",
    rules: ["stopped-waits-for-retry"],
    sha: "2853e934dfbd",
  },
  {
    file: `${CHAT}/actions.ts`,
    code: "createChatActions.remove",
    rules: ["removed-stays-removed"],
    sha: "c768360dc174",
  },
  {
    file: `${CHAT}/start.ts`,
    code: "startDesktopChat",
    rules: ["quit-means-stopped", "close-old-check"],
    sha: "95eadcdabcbb",
  },
  {
    file: `${CHAT}/state.ts`,
    code: "sendingState",
    rules: ["read-the-limit-again", "check-the-ai-again"],
    sha: "2dbd187a0ddf",
  },
  {
    file: `${CHAT}/state.ts`,
    code: "createChatStateReader.everything",
    rules: ["count-the-changes"],
    sha: "81d4e7c54608",
  },
  {
    file: `${CHAT}/feed.ts`,
    code: "openWatch",
    rules: ["count-the-changes", "tick-shows-a-gap"],
    sha: "65ea4bd338f4",
  },
  { file: `${CHAT}/feed.ts`, code: "createChatFeed", rules: ["tick-shows-a-gap"], sha: "c7f2e3831911" },
  {
    file: `${CHAT}/wire.ts`,
    code: "createDesktopChat",
    rules: ["check-the-ai-again", "coach-process-sends"],
    sha: "d49bb28be9e9",
  },
  {
    file: `${CHAT}/history-guard.ts`,
    code: "createChatHistoryGuard",
    rules: ["delete-waits-for-messages", "delete-waits-for-options"],
    sha: "467688799e40",
  },
  {
    file: `${QUEUE}/chat-queue-record.ts`,
    code: "acceptMessage",
    rules: ["accept-once", "removed-stays-removed"],
    sha: "acf1db63252b",
  },
  {
    file: `${QUEUE}/chat-queue-record.ts`,
    code: "isAccepted",
    rules: ["accept-once", "removed-stays-removed"],
    sha: "1fdb50cd327d",
  },
  {
    file: `${QUEUE}/chat-queue-record.ts`,
    code: "removeMessage",
    rules: ["removed-stays-removed"],
    sha: "849ca1320b73",
  },
  {
    file: `${QUEUE}/chat-queue-record.ts`,
    code: "withoutItem",
    rules: ["waiting-option-can-go"],
    sha: "87dd03a015ad",
  },
  {
    file: `${QUEUE}/chat-queue-record.ts`,
    code: "addOption",
    rules: ["first-answer-counts"],
    sha: "0169e89ef1f7",
  },
  { file: `${QUEUE}/chat-queue-record.ts`, code: "claimNext", rules: ["go-in-order"], sha: "fba481ba5154" },
  {
    file: `${QUEUE}/chat-queue-record.ts`,
    code: "waitAgain",
    rules: ["stopped-waits-for-retry"],
    sha: "5ab944ed7062",
  },
  {
    file: `${QUEUE}/chat-queue-record.ts`,
    code: "withoutHold",
    rules: ["check-the-ai-again"],
    sha: "c304085d0ef3",
  },
  {
    file: `${QUEUE}/chat-queue-record.ts`,
    code: "withoutClaim",
    rules: ["stopped-holds-the-queue"],
    sha: "fb00c96c5ca3",
  },
  {
    file: `${QUEUE}/chat-queue-store.ts`,
    code: "ChatQueueStore.reconcile",
    rules: ["close-stored-turns", "quit-means-stopped"],
    sha: "5d1e43f3cc33",
  },
  {
    file: `${ENGINE}/chat-queue-runner.ts`,
    code: "createChatQueueRunner.snapshot",
    rules: ["close-stored-turns", "post-before-close", "card-after-the-turn"],
    sha: "72e9938bb6d6",
  },
  {
    file: `${ENGINE}/chat-queue-runner.ts`,
    code: "createChatQueueRunner.runClaimed",
    rules: ["close-stored-turns", "stopped-holds-the-queue"],
    sha: "af1f9a5fe034",
  },
  {
    file: `${ENGINE}/agent/coach-decision-tool.ts`,
    code: "createCoachDecisionTool",
    rules: ["one-card-per-turn"],
    sha: "3e3d22c4a141",
  },
  {
    file: `${TIMELINE}/delete-history.ts`,
    code: "eraseHistory",
    rules: ["delete-closes-workouts", "delete-keeps-plan-change"],
    sha: "d66f2b841eda",
  },
  {
    file: `${TIMELINE}/delete-history.ts`,
    code: "deleteConversationHistory",
    rules: ["delete-waits-for-messages", "delete-waits-for-options"],
    sha: "92efd06fd86f",
  },
];

type Found = { readonly name: string; readonly node: ts.Node };

function declared(node: ts.Node): Found | undefined {
  const named =
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isPropertyAssignment(node);
  return named && node.name !== undefined ? { name: node.name.getText(), node } : undefined;
}

function find(scope: ts.Node, [name, ...rest]: readonly string[]): ts.Node | undefined {
  if (name === undefined) return scope;
  const queue = scope.getChildren();
  for (const node of queue) {
    if (declared(node)?.name === name) return find(node, rest);
    queue.push(...node.getChildren());
  }
  return undefined;
}

function fingerprint({ file, code }: Fact): string | undefined {
  const text = readFileSync(join(ROOT, file), "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const node = find(source, code.split("."));
  if (node === undefined) return undefined;
  const printed = ts
    .createPrinter({ removeComments: true })
    .printNode(ts.EmitHint.Unspecified, node, source)
    .replace(/\s+/gu, " ");
  return createHash("sha256").update(printed).digest("hex").slice(0, 12);
}

export function checkFacts(rules: readonly string[]): readonly string[] {
  const unknown = FACTS.flatMap((fact) => fact.rules).filter((rule) => !rules.includes(rule));
  return [
    ...unknown.map((rule) => `The model has no rule ${rule}.`),
    ...FACTS.flatMap((fact) => {
      const sha = fingerprint(fact);
      if (sha === fact.sha) return [];
      const where = `${fact.file} ${fact.code}`;
      if (sha === undefined) return [`${where} is gone. It kept ${fact.rules.join(", ")}.`];
      return [
        `${where} changed. Read it again for ${fact.rules.join(", ")}, then set its sha to ${sha}.`,
      ];
    }),
  ];
}

export const FACT_COUNT = FACTS.length;

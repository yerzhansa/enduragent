import type { ModelMessage } from "ai";
import {
  RequestUserDecisionResultSchema,
  type CoachDecisionReadModel,
} from "@enduragent/coach-contract";
import {
  decisionRequestInput,
  estimateMessagesTokens,
  isSourceProvenance,
  setMessageProvenance,
  UNKNOWN_PROVENANCE,
  type ChatLineage,
} from "@enduragent/engine";
import type { TranscriptDecisionRecord } from "@enduragent/core";

export type SessionLine = {
  readonly role: "user" | "assistant" | "system" | "tool";
  readonly content: unknown;
  readonly ts: string;
  readonly decisionKey?: string;
  readonly templateHash?: string;
  readonly assembledHash?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly lineageVersion?: string;
  readonly provenance?: unknown;
};

type AnsweredDecision = Extract<CoachDecisionReadModel, { status: "answered" }>;

const ROLES = new Set(["user", "assistant", "system", "tool"]);
const LINEAGE_KEYS = ["templateHash", "assembledHash", "provider", "model", "lineageVersion"];
const DECISION_TOOL_NAME = "request_user_decision";

function isSessionContent(role: string, content: unknown): boolean {
  if (typeof content === "string") return role !== "tool";
  if (role !== "assistant" && role !== "tool") return false;
  return (
    Array.isArray(content) &&
    content.every(
      (part) =>
        part !== null &&
        typeof part === "object" &&
        !Array.isArray(part) &&
        typeof (part as { type?: unknown }).type === "string",
    )
  );
}

export function parseSessionLine(line: string): SessionLine | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.role !== "string" || !ROLES.has(record.role)) return null;
  if (!isSessionContent(record.role, record.content) || typeof record.ts !== "string") return null;
  if ("decisionKey" in record && typeof record.decisionKey !== "string") return null;
  if (LINEAGE_KEYS.some((key) => key in record && typeof record[key] !== "string")) return null;
  if ("provenance" in record && !isSourceProvenance(record.provenance)) {
    return { ...record, provenance: undefined } as SessionLine;
  }
  return record as SessionLine;
}

export function messagesOf(lines: readonly SessionLine[]): ModelMessage[] {
  return lines.map((line) =>
    setMessageProvenance(
      { role: line.role, content: line.content } as ModelMessage,
      line.role === "user" || !isSourceProvenance(line.provenance)
        ? UNKNOWN_PROVENANCE
        : line.provenance,
    ),
  );
}

export function modelColumns(lines: readonly SessionLine[] | null): {
  readonly modelJson: string | null;
  readonly modelTokens: number;
} {
  if (lines === null || lines.length === 0) return { modelJson: null, modelTokens: 0 };
  return {
    modelJson: JSON.stringify(lines),
    modelTokens: estimateMessagesTokens(messagesOf(lines)),
  };
}

export function turnModelLines(
  userContent: string,
  assistantContent: string,
  lineage: ChatLineage | undefined,
  ts: string,
): SessionLine[] {
  return [
    { role: "user", content: userContent, ts },
    { role: "assistant", content: assistantContent, ts, ...lineage },
  ];
}

function toolCallId(decisionId: string): string {
  return `decision-${decisionId}`;
}

function resultLine(decisionId: string, value: unknown, ts: string): SessionLine {
  return {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: toolCallId(decisionId),
        toolName: DECISION_TOOL_NAME,
        output: { type: "json", value: RequestUserDecisionResultSchema.parse(value) },
      },
    ],
    ts,
    decisionKey: `${decisionId}:result`,
  };
}

function answeredLine(
  decisionId: string,
  { answer, consequence }: Pick<AnsweredDecision, "answer" | "consequence">,
  ts: string,
): SessionLine {
  const told = answer.kind === "message" ? "answered in the next message" : consequence;
  return resultLine(decisionId, { status: "answered", decisionId, answer, consequence: told }, ts);
}

export function decisionModelLines(
  record: TranscriptDecisionRecord,
  decision: CoachDecisionReadModel | null,
): SessionLine[] | null {
  if (record.kind === "decision-requested") {
    const ts = record.requestedAt;
    const request = decisionRequestInput({
      status: "unanswered",
      decisionId: record.decisionId,
      chatId: record.chatId,
      messageId: record.messageId,
      question: record.question,
      options: record.options,
    });
    return [
      ...(record.athleteText === ""
        ? []
        : [
            {
              role: "user" as const,
              content: record.athleteText,
              ts,
              decisionKey: `${record.decisionId}:athlete`,
            },
          ]),
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: toolCallId(record.decisionId),
            toolName: DECISION_TOOL_NAME,
            input: request,
          },
        ],
        ts,
        decisionKey: `${record.decisionId}:request`,
      },
    ];
  }
  if (record.kind === "decision-skipped") {
    return [
      resultLine(
        record.decisionId,
        { status: "skipped", decisionId: record.decisionId },
        record.skippedAt,
      ),
    ];
  }
  if (record.kind === "decision-answered") {
    if (record.turnId === undefined) return null;
    return [answeredLine(record.decisionId, record, record.answeredAt)];
  }
  if (record.kind !== "decision-continuation-completed" || decision?.status !== "answered") {
    return null;
  }
  const ts = record.completedAt;
  const result = answeredLine(record.decisionId, decision, ts);
  if (record.lineage === undefined) return [result];
  return [
    result,
    {
      role: "assistant",
      content: record.coachText,
      ts,
      decisionKey: `${record.decisionId}:continuation:${record.continuationId}`,
      ...record.lineage,
    },
  ];
}

export function localDayFormatter(timezone: string): (ms: number) => string {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return (ms) => format.format(new Date(ms));
}

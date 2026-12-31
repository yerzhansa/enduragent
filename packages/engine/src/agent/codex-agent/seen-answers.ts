import type { ToolCallLog } from "../tool-call-log.js";
import type { CodexNotification } from "./protocol.js";
import { CODEX_TOKEN_COUNT_WAITS_FOR_TOOLS, compareVersions } from "./version.js";

const VERSION_IN_USER_AGENT = /\/(\d+\.\d+\.\d+\S*)/u;

function tokenCountWaitsForTools(userAgent: string): boolean {
  const version = VERSION_IN_USER_AGENT.exec(userAgent)?.[1];
  return version !== undefined && compareVersions(version, CODEX_TOKEN_COUNT_WAITS_FOR_TOOLS) >= 0;
}

export function modelMessageEnds(userAgent: string): (notification: CodexNotification) => boolean {
  const reportsMessageEnd = tokenCountWaitsForTools(userAgent);
  return ({ method }) => reportsMessageEnd && method === "thread/tokenUsage/updated";
}

function startsCompaction({ method, params }: CodexNotification): boolean {
  const { item } = (params ?? {}) as { item?: { type?: unknown } };
  return method === "item/started" && item?.type === "contextCompaction";
}

export function noteSeenAnswers(
  log: ToolCallLog,
  userAgent: string,
): (notification: CodexNotification) => void {
  const endsMessage = modelMessageEnds(userAgent);
  return (notification) => {
    if (startsCompaction(notification)) log.sessionShortened();
    if (endsMessage(notification)) log.messageEnded();
  };
}

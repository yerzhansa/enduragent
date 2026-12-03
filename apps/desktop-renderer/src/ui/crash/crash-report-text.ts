export function crashStackFrames(error: unknown): {
  readonly errorType: string;
  readonly stack: string;
} {
  const value = (typeof error === "object" && error !== null ? error : {}) as {
    readonly name?: unknown;
    readonly message?: unknown;
    readonly stack?: unknown;
  };
  const errorType = typeof value.name === "string" ? value.name : "Error";
  if (typeof value.stack !== "string") return { errorType, stack: "" };
  const message = typeof value.message === "string" ? value.message : "";
  const head = message.length === 0 ? errorType : `${errorType}: ${message}`;
  const rest = value.stack.startsWith(head) ? value.stack.slice(head.length) : value.stack;
  const firstFrame = rest.search(/^[ \t]*at /mu);
  return { errorType, stack: firstFrame === -1 ? "" : rest.slice(firstFrame) };
}

export interface CrashReportLabels {
  readonly errorType: string;
  readonly where: string;
  readonly appVersion: string;
  readonly os: string;
  readonly time: string;
}

export function crashReportCopyText(
  preview: DesktopCrashReportPreview,
  labels: CrashReportLabels,
  time: string | null,
): string {
  const lines = [`${labels.errorType}: ${preview.errorType}`];
  if (preview.where.length > 0) lines.push(`${labels.where}:`, preview.where);
  lines.push(`${labels.appVersion}: ${preview.appVersion}`, `${labels.os}: ${preview.os}`);
  if (time !== null) lines.push(`${labels.time}: ${time}`);
  return lines.join("\n");
}

export const CRASH_REPORT_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

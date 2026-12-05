import { usePhrasebook } from "@enduragent/i18n/react";
import { cn } from "@enduragent/ui";
import type { ReactElement } from "react";
import { CRASH_REPORT_TIME_FORMAT, type CrashReportLabels } from "./crash-report-text";

export function useCrashReportLabels(): CrashReportLabels {
  const { say } = usePhrasebook();
  return {
    errorType: say("crash.page.field.errorType"),
    where: say("crash.page.field.where"),
    appVersion: say("crash.page.field.appVersion"),
    os: say("crash.page.field.os"),
    time: say("crash.page.field.time"),
  };
}

export function useCrashReportTime(preview: DesktopCrashReportPreview): string | null {
  const { format } = usePhrasebook();
  return preview.time === null
    ? null
    : format.date(new Date(preview.time), CRASH_REPORT_TIME_FORMAT);
}

export function CrashReportFields(props: {
  readonly preview: DesktopCrashReportPreview;
  readonly stackSurface: "surface" | "surface-2";
  readonly className?: string;
}): ReactElement {
  const labels = useCrashReportLabels();
  const time = useCrashReportTime(props.preview);
  const value = "min-w-0 font-mono text-xs text-ink";
  return (
    <dl
      className={cn(
        "m-0 grid grid-cols-[130px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-left text-xs",
        props.className,
      )}
      data-crash-report-fields=""
    >
      <dt className="text-ink-2">{labels.errorType}</dt>
      <dd className={cn("m-0", value)} data-crash-field="errorType">
        {props.preview.errorType}
      </dd>
      {props.preview.where.length === 0 ? null : (
        <>
          <dt className="text-ink-2">{labels.where}</dt>
          <dd className="m-0 min-w-0">
            <pre
              className={cn(
                "m-0 overflow-x-auto rounded-ctl border border-line px-2 py-1.5 font-mono text-xs whitespace-pre text-ink",
                props.stackSurface === "surface" ? "bg-surface" : "bg-surface-2",
              )}
              data-crash-field="where"
            >
              {props.preview.where}
            </pre>
          </dd>
        </>
      )}
      <dt className="text-ink-2">{labels.appVersion}</dt>
      <dd className={cn("m-0", value)} data-crash-field="appVersion">
        {props.preview.appVersion}
      </dd>
      <dt className="text-ink-2">{labels.os}</dt>
      <dd className={cn("m-0", value)} data-crash-field="os">
        {props.preview.os}
      </dd>
      {time === null ? null : (
        <>
          <dt className="text-ink-2">{labels.time}</dt>
          <dd className={cn("m-0", value)} data-crash-field="time">
            {time}
          </dd>
        </>
      )}
    </dl>
  );
}

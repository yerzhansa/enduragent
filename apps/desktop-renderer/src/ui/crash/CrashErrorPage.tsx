import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import type { ReactElement } from "react";
import { APP_VERSION } from "../../app-version";
import { useCrashPageReport } from "../../crash/crash-report-controller";
import { PLATFORM_COPY } from "../../platform-copy";
import { CrashReportFields, useCrashReportLabels, useCrashReportTime } from "./CrashReportFields";
import { crashReportCopyText } from "./crash-report-text";

const PRODUCT = "Enduragent";

function CopyButton(props: {
  readonly preview: DesktopCrashReportPreview;
  readonly copy: (text: string) => Promise<boolean>;
}): ReactElement {
  const { say } = usePhrasebook();
  const labels = useCrashReportLabels();
  const time = useCrashReportTime(props.preview);
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      onClick={() => void props.copy(crashReportCopyText(props.preview, labels, time))}
    >
      {say("crash.page.copy")}
    </Button>
  );
}

export function CrashErrorPage(props: {
  readonly errorType: string;
  readonly stack: string;
}): ReactElement {
  const { say } = usePhrasebook();
  const { preview, canSend, sendState, send, restart, copy } = useCrashPageReport(props);

  const reportButton =
    sendState === "sending" ? (
      <Button type="button" variant="outline" disabled aria-busy="true">
        <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        {say("crash.page.sending")}
      </Button>
    ) : sendState === "sent" ? (
      <Button type="button" variant="outline" disabled>
        <Check className="text-ok" aria-hidden="true" />
        {say("crash.page.sent")}
      </Button>
    ) : (
      <Button type="button" variant="outline" onClick={send}>
        {sendState === "failed" ? say("crash.page.retry") : say("crash.page.report")}
      </Button>
    );

  const statusLine =
    sendState === "sent" ? (
      <p className="-mt-1.5 mb-0 text-xs text-ok" role="status">
        {say("crash.page.thanks")}
      </p>
    ) : sendState === "failed" ? (
      <p className="-mt-1.5 mb-0 text-xs text-danger" role="alert">
        {say("crash.page.failed")}
      </p>
    ) : (
      <p className="-mt-1.5 mb-0 text-xs text-ink-2">{say("crash.page.consent")}</p>
    );

  return (
    <div
      className="fixed inset-0 overflow-auto bg-bg font-sans text-sm text-ink"
      data-crash-page={sendState}
    >
      <div className="flex min-h-full items-center justify-center px-6 py-11">
        <section
          className="flex w-full max-w-[620px] flex-col items-center gap-4.5 text-center"
          aria-labelledby="crash-page-title"
        >
          <span
            className="flex size-11 items-center justify-center rounded-full bg-danger/10 text-danger"
            aria-hidden="true"
          >
            <TriangleAlert className="size-5.5" />
          </span>
          <h1 id="crash-page-title" className="m-0 text-lg font-semibold text-ink">
            {say("crash.page.title")}
          </h1>
          <p className="-mt-2 mb-0 max-w-[520px] text-sm text-ink-2">
            {say("crash.page.body", { computer: PLATFORM_COPY.computer })}
          </p>
          <div className="flex flex-wrap justify-center gap-2.5">
            <Button type="button" onClick={restart}>
              {say("crash.page.restart", { product: PRODUCT })}
            </Button>
            {canSend === true ? reportButton : null}
          </div>
          {canSend === true ? statusLine : null}
          {preview === null ? null : (
            <section
              className="w-full overflow-hidden rounded-card border border-line bg-surface text-left"
              aria-labelledby="crash-page-preview"
              data-crash-preview=""
            >
              <div className="flex items-center justify-between gap-2.5 border-b border-line px-3 py-2">
                <h2 id="crash-page-preview" className="m-0 text-sm font-semibold text-ink">
                  {say("crash.page.preview")}
                </h2>
                <CopyButton preview={preview} copy={copy} />
              </div>
              <CrashReportFields
                preview={preview}
                stackSurface="surface-2"
                className="px-3 py-2.5"
              />
              <div className="flex flex-col gap-1 px-3 pb-2.5 text-xs text-ink-2">
                <span>{say("crash.page.leftOut")}</span>
                <span>{say("crash.page.paths")}</span>
              </div>
            </section>
          )}
          <span className="text-xs text-ink-2">
            {say("crash.page.version", { version: APP_VERSION })}
          </span>
        </section>
      </div>
    </div>
  );
}

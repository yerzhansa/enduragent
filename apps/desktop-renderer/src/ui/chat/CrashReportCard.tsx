import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { Check, CircleAlert, LoaderCircle } from "lucide-react";
import { useId, useState, type ReactElement } from "react";
import { useSavedCrashReports } from "../../crash/crash-report-controller";
import { PLATFORM_COPY } from "../../platform-copy";
import { CrashReportFields } from "../crash/CrashReportFields";
import { useEnduragentStore } from "../../state/store";
import { usageNoticeHoldsComposerSlot } from "../../state/usage-slice";

const PRODUCT = "Enduragent";

export function CrashReportCard(): ReactElement | null {
  const { say } = usePhrasebook();
  const previewId = useId();
  const usageNoticeFirst = useEnduragentStore(usageNoticeHoldsComposerSlot);
  const { state, send, dismiss } = useSavedCrashReports();
  const [previewOpen, setPreviewOpen] = useState(false);

  if (
    state.status === "loading" ||
    state.status === "none" ||
    state.status === "dismissing" ||
    usageNoticeFirst
  ) {
    return null;
  }

  if (state.status === "sent") {
    return (
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-surface-2 px-3.5 py-2.5 text-sm text-ok"
        role="status"
        data-crash-card="sent"
      >
        <Check className="size-4" aria-hidden="true" />
        {say("crash.next.sent", { count: state.count })}
      </div>
    );
  }

  if (state.status === "failed") {
    return (
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-surface-2 px-3.5 py-2.5 text-sm text-ink-2"
        role="status"
        data-crash-card="failed"
      >
        {say("crash.next.failed")}
      </div>
    );
  }

  const { reports } = state;
  const count = reports.length;
  const sending = state.status === "sending";

  return (
    <section
      className="bg-surface-2"
      aria-labelledby={`${previewId}-title`}
      data-crash-card={sending ? "sending" : "asking"}
    >
      <div className="flex flex-wrap items-start gap-x-3.5 gap-y-2.5 px-3.5 py-3" role="status">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-0.5">
          <h2 id={`${previewId}-title`} className="m-0 text-sm font-semibold text-ink">
            {say("crash.next.title", { count, product: PRODUCT })}
          </h2>
          <p className="m-0 text-sm text-ink-2">{say("crash.next.body", { count })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="link"
            className="px-1.5 underline"
            aria-expanded={previewOpen}
            aria-controls={`${previewId}-preview`}
            onClick={() => setPreviewOpen((open) => !open)}
          >
            {say("crash.next.preview")}
          </Button>
          <Button type="button" variant="outline" disabled={sending} onClick={dismiss}>
            {say("crash.next.dontSend")}
          </Button>
          <Button type="button" disabled={sending} aria-busy={sending} onClick={send}>
            {sending ? (
              <>
                <LoaderCircle
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                {say("crash.page.sending")}
              </>
            ) : (
              say("crash.next.send", { count })
            )}
          </Button>
        </div>
      </div>
      {previewOpen ? (
        <div id={`${previewId}-preview`} className="border-t border-line" data-crash-preview="">
          {reports.map((preview, index) => (
            <div
              key={index}
              className="flex flex-col gap-1.5 border-line px-3.5 py-2.5 not-first:border-t"
            >
              <CrashReportFields preview={preview} stackSurface="surface" />
              <p className="m-0 text-xs text-ink-2">
                {preview.kind === "native"
                  ? say("crash.next.native", { computer: PLATFORM_COPY.computer })
                  : say("crash.page.leftOut")}
              </p>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

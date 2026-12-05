import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, cn } from "@enduragent/ui";
import { Info } from "lucide-react";
import { useEffect, type ReactElement } from "react";
import {
  usageNoticeCardVisible,
  usageNoticeHoldsComposerSlot,
  usageNoticePending,
} from "../../state/usage-slice";
import { useEnduragentStore } from "../../state/store";
import {
  CHAT_USAGE_COPY,
  chatUsageOffNoCheckIn,
  USAGE_LINK_CLASS,
  USAGE_PRIVACY_HREF,
} from "./copy";

export type UsageNoticePlacement = "composer" | "page";

export function UsageNoticeCard(props: {
  readonly placement: UsageNoticePlacement;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const visible = useEnduragentStore(
    props.placement === "composer" ? usageNoticeHoldsComposerSlot : usageNoticeCardVisible,
  );
  const pending = useEnduragentStore(usageNoticePending);
  const busy = useEnduragentStore((state) => state.usage.busy);
  const checkInOffBy = useEnduragentStore((state) => state.usage.view?.checkInOffBy ?? null);
  const actions = useEnduragentStore((state) => state.usageActions);

  useEffect(() => {
    if (visible && pending) actions?.noticeShown();
  }, [actions, pending, visible]);

  if (!visible) return null;
  const frame = cn(
    "bg-surface-2",
    props.placement === "page" && "overflow-hidden rounded-card border border-line",
  );
  if (!pending) {
    return (
      <div className={props.placement === "page" ? "px-7 pb-5" : undefined}>
        <div
          className={cn(frame, "flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5")}
          data-usage-notice="undo"
          role="status"
          aria-live="polite"
        >
          <span className="min-w-50 flex-1 text-sm leading-tight text-ink-2">
            {say(checkInOffBy === null ? CHAT_USAGE_COPY.off : chatUsageOffNoCheckIn(checkInOffBy))}
          </span>
          <Button
            type="button"
            variant="ghost"
            className="px-1.5 text-brand underline underline-offset-2"
            disabled={busy || actions === null}
            onClick={() => actions?.undoTurnOff()}
          >
            {say(CHAT_USAGE_COPY.undo)}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className={props.placement === "page" ? "px-7 pb-5" : undefined}>
      <section
        className={cn(frame, "flex flex-wrap items-start gap-x-3.5 gap-y-2.5 px-3.5 py-3")}
        data-usage-notice="card"
        aria-label={say(CHAT_USAGE_COPY.title)}
      >
        <Info className="mt-0.5 size-4 flex-none text-brand" aria-hidden="true" />
        <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-0.5">
          <p className="m-0 text-sm leading-tight font-semibold text-ink">
            {say(CHAT_USAGE_COPY.title)}
          </p>
          <p className="m-0 text-sm leading-tight text-ink-2">{say(CHAT_USAGE_COPY.body)}</p>
          <p className="m-0 text-xs text-ink-2">{say(CHAT_USAGE_COPY.later)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            className={cn(USAGE_LINK_CLASS, "mr-1 text-sm")}
            href={USAGE_PRIVACY_HREF}
            target="_blank"
            rel="noopener noreferrer"
          >
            {say(CHAT_USAGE_COPY.details)}
          </a>
          <Button
            type="button"
            variant="outline"
            disabled={busy || actions === null}
            onClick={() => actions?.turnOffFromNotice()}
          >
            {say(CHAT_USAGE_COPY.turnOff)}
          </Button>
          <Button
            type="button"
            disabled={busy || actions === null}
            onClick={() => actions?.acknowledge()}
          >
            {say(CHAT_USAGE_COPY.ok)}
          </Button>
        </div>
      </section>
    </div>
  );
}

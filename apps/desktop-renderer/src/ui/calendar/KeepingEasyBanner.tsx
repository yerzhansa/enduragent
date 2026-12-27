import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@enduragent/ui";
import { Activity } from "lucide-react";
import type { ReactElement } from "react";
import type { PlanCalendarRead } from "../../calendar/grid";
import { bannerConfirm } from "../../calendar/life-happened";
import { useEnduragentStore } from "../../state/store";
import { useCalendarText } from "./calendar-text";
import { FeelBetterConfirm } from "./LifeHappenedConfirms";

export function KeepingEasyBanner(props: { readonly read: PlanCalendarRead }): ReactElement | null {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const state = useEnduragentStore((store) => store.lifeHappened);
  const actions = useEnduragentStore((store) => store.lifeHappenedActions);
  const library = useEnduragentStore((store) => store.planLibrary.value);
  const easy = props.read.plan?.keepingEasy ?? null;
  if (easy === null) return null;
  const open = state.open === "banner";
  const confirm = bannerConfirm(props.read, library);
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-card border border-line bg-surface py-2 pr-2 pl-4 text-sm text-ink"
      data-parity="keeping-easy-banner"
    >
      <Activity className="size-4 flex-none text-brand" aria-hidden="true" />
      <span className="flex-1">
        <span className="font-semibold">
          {say("plan.calendar.lifeHappened.banner.lead", {
            date: text.weekdayDayMonth(easy.endDateKey),
          })}
        </span>{" "}
        {say("plan.calendar.lifeHappened.banner.body")}
      </span>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) actions?.feelBetter();
          else actions?.close();
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="outline"
              data-usage="calendar.keep-easy.feel-better"
              className="aria-expanded:border-brand aria-expanded:bg-brand-soft aria-expanded:text-brand"
            />
          }
          data-parity="feel-better"
        >
          {say("plan.calendar.lifeHappened.banner.feelBetter")}
        </PopoverTrigger>
        <PopoverContent
          side="bottom"
          align="end"
          className="w-86.5 gap-2.5 border-line p-3"
          data-parity="feel-better-popover"
        >
          <FeelBetterConfirm read={props.read} change={confirm?.change ?? null} busy={state.busy} />
          {state.error === null ? null : (
            <p
              role="alert"
              className="m-0 rounded-ctl border border-danger bg-danger/10 px-2.5 py-2 text-xs text-danger"
            >
              {say(
                state.error === "changed"
                  ? "plan.calendar.lifeHappened.error.changed"
                  : "plan.calendar.lifeHappened.error.failed",
              )}
            </p>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

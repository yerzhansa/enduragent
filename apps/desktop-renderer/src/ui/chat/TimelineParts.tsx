import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { addDays } from "../../calendar/dates";
import type { TimelineDivider as Divider } from "../../chat/timeline-dividers";
import { useEnduragentStore } from "../../state/store";
import { useCalendarText } from "../calendar/calendar-text";
import { TimelineDivider, TimelineStatus, type TimelineStatusState } from "../kit-next/timeline";
import { usePlanDate } from "../plan-date";

export function isoOfDateKey(dateKey: number): string {
  const text = String(dateKey).padStart(8, "0");
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

export function TimelineDividerRow(props: {
  readonly divider: Divider;
  readonly todayDateKey: number;
}): ReactElement {
  const { say } = usePhrasebook();
  const planDate = usePlanDate();
  const text = useCalendarText();
  const { divider, todayDateKey } = props;
  if (divider.kind === "day") {
    const sameYear = Math.floor(divider.dateKey / 10_000) === Math.floor(todayDateKey / 10_000);
    const date = planDate(isoOfDateKey(divider.dateKey), {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
    });
    const label =
      divider.dateKey === todayDateKey
        ? say("chat.history.today", { date })
        : divider.dateKey === addDays(todayDateKey, -1)
          ? say("chat.history.yesterday", { date })
          : date;
    return (
      <TimelineDivider
        variant="day"
        label={label}
        data-timeline-day={isoOfDateKey(divider.dateKey)}
      />
    );
  }
  const { week } = divider;
  const range =
    week.startDateKey === week.endDateKey
      ? text.dayMonth(week.startDateKey)
      : text.weekRange(week.startDateKey, week.endDateKey);
  return (
    <TimelineDivider
      variant="week"
      label={
        week.kind === "training"
          ? say("chat.history.trainingWeek", { week: week.week, range })
          : range
      }
      detail={
        week.kind === "training"
          ? week.planName
          : week.kind === "before-plan"
            ? say("chat.history.beforePlan")
            : say("chat.history.noPlan")
      }
    />
  );
}

export function TimelineTop(props: { readonly firstDateKey: number | null }): ReactElement {
  const { say } = usePhrasebook();
  const planDate = usePlanDate();
  const status = useEnduragentStore((state) => state.chat.hydrationStatus);
  const hasEarlier = useEnduragentStore((state) => state.chat.hydrationHasEarlier);
  const migration = useEnduragentStore((state) => state.chat.migration);
  const actions = useEnduragentStore((state) => state.chatActions);
  const history: TimelineStatusState | null =
    status === "failed"
      ? {
          kind: "failed",
          label: say("chat.history.failure"),
          retryLabel: say("chat.history.retry"),
          onRetry: () => actions?.retryHydration(),
        }
      : hasEarlier || status === "loading"
        ? { kind: "loading", label: say("chat.history.loading") }
        : props.firstDateKey !== null && status === "ready"
          ? {
              kind: "start",
              title: say("chat.history.start"),
              date: planDate(isoOfDateKey(props.firstDateKey)),
            }
          : null;
  const moving: TimelineStatusState | null =
    migration === "failed"
      ? {
          kind: "failed",
          label: say("chat.history.migrationFailed"),
          retryLabel: say("chat.history.retry"),
          onRetry: () => actions?.retryMigration(),
        }
      : migration === "retrying"
        ? { kind: "loading", label: say("chat.history.migrationRetrying") }
        : null;
  return (
    <div className="chat-history-top grid gap-row empty:hidden">
      {moving === null ? null : <TimelineStatus state={moving} data-timeline-status="migration" />}
      <TimelineStatus
        state={history ?? { kind: "loading", label: "" }}
        data-timeline-status="history"
        hidden={history === null}
      />
    </div>
  );
}

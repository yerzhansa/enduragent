import { usePhrasebook } from "@enduragent/i18n/react";
import { useId, type ReactElement } from "react";
import { KeepFocusButton } from "../kit-next/keep-focus";

export interface WorkoutChangeFact {
  readonly id: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

export function WorkoutChangeConfirm(props: {
  readonly title: string;
  readonly detail?: string;
  readonly facts: readonly WorkoutChangeFact[];
  readonly empty?: string;
  readonly intervalsLine: string | null;
  readonly busy: boolean;
  readonly onApprove: () => void;
  readonly onNotNow: () => void;
  readonly parity: string;
}): ReactElement {
  const { say } = usePhrasebook();
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      aria-busy={props.busy}
      className="flex flex-col gap-1.5 rounded-ctl border border-line bg-surface-2 p-3"
      data-parity={props.parity}
    >
      <p className="m-0 text-xs font-semibold tracking-wide text-ink-2 uppercase">
        {say("plan.calendar.lifeHappened.confirm.eyebrow")}
      </p>
      <p id={titleId} className="m-0 text-sm font-semibold text-ink">
        {props.title}
      </p>
      {props.detail === undefined ? null : <p className="m-0 text-xs text-ink-2">{props.detail}</p>}
      {props.facts.length === 0 ? (
        props.empty === undefined ? null : (
          <p className="m-0 border-t border-line py-1.5 text-xs text-ink-2">{props.empty}</p>
        )
      ) : (
        <div
          className="grid grid-cols-[minmax(4rem,max-content)_minmax(0,1fr)]"
          data-parity="confirm-facts"
        >
          {props.facts.map((fact) => (
            <p
              key={fact.id}
              className="col-span-2 m-0 grid grid-cols-subgrid gap-2 border-t border-line py-1.5 text-xs text-ink"
            >
              <span className="text-ink-2">{fact.label}</span>
              <span>
                <span className="text-ink-2">{fact.before}</span>
                {` ${say("plan.calendar.lifeHappened.confirm.arrow")} `}
                <span className="font-semibold">{fact.after}</span>
              </span>
            </p>
          ))}
        </div>
      )}
      {props.intervalsLine === null ? null : (
        <p className="m-0 text-xs text-ink-2">{props.intervalsLine}</p>
      )}
      <div className="mt-1 flex justify-end gap-2">
        <KeepFocusButton
          type="button"
          variant="outline"
          disabled={props.busy}
          onClick={props.onNotNow}
          data-usage="calendar.today.decline-change"
          data-parity="confirm-not-now"
        >
          {say("plan.calendar.lifeHappened.confirm.notNow")}
        </KeepFocusButton>
        <KeepFocusButton
          type="button"
          disabled={props.busy}
          onClick={props.onApprove}
          data-usage="calendar.today.confirm-change"
          data-parity="confirm-approve"
        >
          {say("plan.calendar.lifeHappened.confirm.approve")}
        </KeepFocusButton>
      </div>
    </section>
  );
}

import { usePhrasebook } from "@enduragent/i18n/react";
import { Check } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type { OnboardingSurfaceState } from "../../onboarding/controller";
import { errorSection, type SetupErrorSection } from "../../onboarding/lanes";
import { ERROR_COPY } from "./copy";
import { shownSetupError, useIntervalsRecovery } from "./intervals-recovery";
import { placementId, type SetupPlacement } from "./SetupCard";

export type SetupRowStatus = "ready" | "attention" | "pending" | "none";

const TITLE_CLASS = "flex items-center gap-1.5 text-sm font-medium";

export function StatusDisc(props: {
  readonly status: SetupRowStatus;
  readonly placement: SetupPlacement;
}): ReactElement | null {
  if (props.status === "none") return null;
  if (props.status === "ready") {
    return (
      <span
        data-setup-disc="ready"
        className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--ok)_18%,transparent)] text-ok"
      >
        <Check size={11} strokeWidth={3.2} aria-hidden="true" />
      </span>
    );
  }
  if (props.status === "attention") {
    return (
      <span
        data-setup-disc="attention"
        className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--warn)_18%,transparent)] text-xs font-semibold text-warn"
        aria-hidden="true"
      >
        !
      </span>
    );
  }
  return (
    <span
      data-setup-disc="pending"
      className={
        props.placement === "coach"
          ? "size-[18px] shrink-0 rounded-full border-[1.5px] border-dashed border-ink-3"
          : "size-[18px] shrink-0 rounded-full border border-dashed border-line-2"
      }
    />
  );
}

export function SetupRow(props: {
  readonly id: string;
  readonly placement?: SetupPlacement;
  readonly dataProvider?: string;
  readonly status: SetupRowStatus;
  readonly title: string;
  readonly badge?: string;
  readonly subtitle: ReactNode;
  readonly info?: ReactNode;
  readonly trailing?: ReactNode;
  readonly titleFor?: string;
  readonly announce?: string;
}): ReactElement {
  const placement = props.placement ?? "settings";
  const coach = placement === "coach";
  const titleContent = (
    <>
      {props.title}
      {props.badge === undefined ? null : (
        <span className="inline-flex h-5 items-center rounded-chip bg-accent px-1.5 text-xs font-medium text-accent-foreground">
          {props.badge}
        </span>
      )}
      {props.info}
    </>
  );
  const title =
    props.titleFor === undefined ? (
      <span className={coach ? `${TITLE_CLASS} gap-2` : TITLE_CLASS} data-setup-row-title="">
        {titleContent}
      </span>
    ) : (
      <label className={TITLE_CLASS} data-setup-row-title="" htmlFor={props.titleFor}>
        {titleContent}
      </label>
    );
  const text = (
    <div className="min-w-0 flex-1">
      {title}
      <span
        className={
          props.status === "attention"
            ? "mt-px block text-xs text-warn-ink"
            : "mt-px block text-xs text-ink-2"
        }
        data-setup-row-subtitle=""
      >
        {props.subtitle}
      </span>
      <span className="sr-only" role="status" aria-live="polite" data-setup-announce={props.id}>
        {props.announce ?? ""}
      </span>
    </div>
  );

  return (
    <div
      className={
        coach
          ? "flex w-full flex-wrap items-center gap-y-2 border-t border-line py-3"
          : "flex w-full items-center gap-[11px] px-[15px] py-3"
      }
      data-setup-row={props.id}
      data-state={props.status}
      {...(props.dataProvider === undefined ? {} : { "data-provider": props.dataProvider })}
    >
      {coach ? (
        <>
          <div className="flex min-w-0 flex-[1_1_260px] items-center gap-3">
            <StatusDisc status={props.status} placement={placement} />
            {text}
          </div>
          {props.trailing === undefined || props.trailing === null ? null : (
            <div className="ml-[30px] flex flex-wrap items-center gap-2">{props.trailing}</div>
          )}
        </>
      ) : (
        <>
          <StatusDisc status={props.status} placement={placement} />
          {text}
          {props.trailing}
        </>
      )}
    </div>
  );
}

export function SetupSubPanel(props: {
  readonly name: string;
  readonly placement?: SetupPlacement;
  readonly id?: string;
  readonly children: ReactNode;
}): ReactElement {
  if (props.placement === "coach" || props.placement === "reply") {
    return (
      <div
        className={
          props.placement === "coach"
            ? "mb-3 ml-[30px] flex flex-col gap-2 rounded-ctl bg-sunk p-3"
            : "flex flex-col gap-2 rounded-ctl bg-sunk p-3"
        }
        data-setup-panel={props.name}
        {...(props.id === undefined ? {} : { id: props.id })}
      >
        {props.children}
      </div>
    );
  }
  return (
    <div
      className="flex w-full items-start gap-[11px] bg-sunk px-[15px] py-3"
      data-setup-panel={props.name}
      {...(props.id === undefined ? {} : { id: props.id })}
    >
      <span className="w-[18px] shrink-0" />
      <div className="min-w-0 flex-1">{props.children}</div>
    </div>
  );
}

export function setupErrorId(placement: SetupPlacement): string {
  return placementId("onboarding-error", placement);
}

export function SetupError(props: {
  readonly surface: OnboardingSurfaceState;
  readonly section: SetupErrorSection;
  readonly placement: SetupPlacement;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const wizard = props.surface.wizard;
  const shown = shownSetupError(wizard.fixedError, useIntervalsRecovery(props.surface));
  if (errorSection(wizard.fixedError, props.surface.lastCommit) !== props.section) return null;
  return (
    <p id={setupErrorId(props.placement)} className="mt-2 text-sm text-danger">
      {shown === null ? "" : say(ERROR_COPY[shown])}
    </p>
  );
}

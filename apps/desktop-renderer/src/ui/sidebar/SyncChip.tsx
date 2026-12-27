import type { Message } from "@enduragent/i18n";
import { msg } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { useEffect, useRef, type ReactElement } from "react";
import { Button, InfoTooltip } from "@enduragent/ui";
import { cn } from "@enduragent/ui";
import {
  setManualSyncFocusFallback,
  setManualSyncFocusTarget,
} from "../../state/manual-sync-focus";
import { setupSignInBlocked, setupStatus } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { intervalsPastedKeyRetired, intervalsSignInNeedsRenewal } from "../../state/sync-slice";
import { recordUsage } from "../../usage-events/record";
import type { TrainingContextViewState } from "../../training-context/controller";
import {
  sourceRestrictionSummary,
  SYNC_RUNNING_COPY,
  type ManualSyncViewState,
} from "../../training-context/manual-sync";
import {
  focusTrainingRestrictionIfPresent,
  requestTrainingRestrictionFocus,
  STRAVA_HELP_HREF,
  STRAVA_RESTRICTION_CARD_ID,
} from "../settings/restriction-focus";

import { manualSyncActionMessage, manualSyncStatusMessage } from "./copy";

type SyncChipStatus =
  | "loading"
  | "syncing"
  | "syncing-rides"
  | "attention"
  | "synced"
  | "never"
  | "no-data"
  | "unavailable";

function syncChipStatus(
  training: TrainingContextViewState,
  sync: ManualSyncViewState,
): SyncChipStatus {
  if (sync.busy) return "syncing";
  if (sync.tone === "failure" || sync.tone === "partial") return "attention";
  if (training.status === "loading") return "loading";
  if (training.status === "refresh-unavailable") return "attention";
  if (training.status === "unavailable") return "unavailable";
  if (sync.tone === "success") return "synced";
  if (training.metadata !== null && training.metadata.lastSynced !== null) return "synced";
  return "never";
}

const HEADLINE: Readonly<Record<SyncChipStatus, Message>> = {
  loading: msg("sidebar.sync.headline.loading"),
  syncing: msg("sidebar.sync.headline.syncing"),
  "syncing-rides": msg("sidebar.sync.headline.syncingRides"),
  attention: msg("sidebar.sync.headline.attention"),
  synced: msg("sidebar.sync.headline.synced"),
  never: msg("sidebar.sync.headline.never"),
  "no-data": msg("sidebar.sync.headline.noTrainingData"),
  unavailable: msg("sidebar.sync.headline.unavailable"),
};

const SIGN_IN_REJECTED_HEADLINE = msg("sidebar.sync.headline.signInRejected", {
  intervals: "Intervals.icu",
});

const PASTED_KEY_HEADLINE = msg("sidebar.sync.headline.legacyKey", {
  intervals: "Intervals.icu",
});

export function SyncChip(): ReactElement {
  const { say, format } = usePhrasebook();
  const training = useEnduragentStore((store) => store.training);
  const sync = useEnduragentStore((store) => store.sync);
  const actions = useEnduragentStore((store) => store.syncActions);
  const setActiveView = useEnduragentStore((store) => store.setActiveView);
  const requestIntervalsSignIn = useEnduragentStore((store) => store.requestIntervalsSignIn);
  const setupBusy = useEnduragentStore(setupSignInBlocked);
  const keyRetired = useEnduragentStore(intervalsPastedKeyRetired);
  const renewalNeeded = useEnduragentStore(intervalsSignInNeedsRenewal);
  const pastedKey = keyRetired && !sync.busy;
  const signInRejected = !keyRetired && renewalNeeded && !sync.busy;
  const signInNeeded = pastedKey || signInRejected;
  const firstSyncRunning = useEnduragentStore((store) => store.firstSync.status === "syncing");
  const noTrainingData = useEnduragentStore(
    (store) =>
      setupStatus(store) === "loaded" &&
      !store.onboarding.readiness.trainingData &&
      store.onboarding.wizard.credentialStatus["intervals-icu"] !== "configured",
  );
  const chip = useRef<HTMLButtonElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const status: SyncChipStatus = signInNeeded
    ? "attention"
    : firstSyncRunning
      ? "syncing-rides"
      : noTrainingData
        ? "no-data"
        : syncChipStatus(training, sync);
  const quiet = status === "syncing-rides" || status === "no-data";
  const restriction = sourceRestrictionSummary(sync.droppedActivities, "STRAVA");
  const formattedCount = format.number(restriction?.count ?? 0, { useGrouping: false });
  const message = manualSyncStatusMessage(sync, formattedCount);
  const detail =
    signInNeeded || quiet || message === null || sync.message === SYNC_RUNNING_COPY
      ? null
      : say(message);
  const action =
    sync.busy || quiet
      ? null
      : say(
          status === "synced"
            ? msg("sidebar.sync.action.again")
            : manualSyncActionMessage(sync.label),
        );
  const headline = say(
    pastedKey ? PASTED_KEY_HEADLINE : signInRejected ? SIGN_IN_REJECTED_HEADLINE : HEADLINE[status],
  );
  const statusAnnouncement = detail ?? (sync.busy || signInNeeded || quiet ? headline : null);
  const restrictionVars = { count: restriction?.count ?? 0, formattedCount, source: "Strava" };
  const restrictionLabel =
    restriction === null
      ? null
      : say("sidebar.sync.restriction.label", { ...restrictionVars, count: restriction.count });

  useEffect(() => {
    setManualSyncFocusFallback(wrapper.current);
    return () => setManualSyncFocusFallback(null);
  }, []);

  return (
    <div
      ref={wrapper}
      tabIndex={-1}
      className="relative grid min-h-ctl min-w-0 w-full grid-cols-[7px_minmax(0,1fr)] items-start gap-x-2 px-row py-1.5 text-left text-xs font-normal text-ink-2"
      data-sync-chip=""
      data-status={status}
    >
      <Button
        data-usage="sidebar.sync.start"
        type="button"
        ref={chip}
        variant="ghost"
        size="default"
        className="sync-chip absolute inset-0 z-0 h-auto w-full p-0"
        data-status={status}
        disabled={sync.disabled || actions === null || status === "no-data"}
        aria-label={
          action === null
            ? headline
            : detail === null
              ? say("sidebar.sync.ariaLabel", { action, headline })
              : say("sidebar.sync.ariaLabelDetail", { action, headline, detail })
        }
        onClick={(event) => {
          const keyboard = event.detail === 0;
          setManualSyncFocusTarget(keyboard ? chip.current : null);
          actions?.request(keyboard ? "keyboard" : "pointer");
        }}
      />
      <span
        className={cn(
          "pointer-events-none relative z-[1] mt-[5px] size-[7px] rounded-full bg-ink-3",
          (status === "synced" || status === "syncing-rides") && "bg-ok",
          status === "syncing" && "bg-ink-2",
          status === "no-data" && "bg-line-2",
          (status === "attention" || status === "unavailable") && "bg-warn",
        )}
        data-status={status}
        aria-hidden="true"
      />
      <span className="pointer-events-none relative z-[1] min-w-0">
        <span
          className={status === "synced" ? "sr-only" : "block whitespace-normal"}
          data-sync-headline=""
          aria-hidden="true"
        >
          {headline}
        </span>
        <span
          className={cn(
            detail === null || status === "synced"
              ? "sr-only"
              : "mt-px block whitespace-normal text-ink-2",
          )}
          data-sync-detail=""
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {statusAnnouncement}
        </span>
        {restriction === null ? null : (
          <InfoTooltip
            label={say("sidebar.sync.restriction.tooltipLabel")}
            title={say("sidebar.sync.restriction.tooltipLead", {
              ...restrictionVars,
              count: restriction.count,
            })}
            trigger={
              <a
                data-usage="sidebar.sync.fix-strava"
                href={`#${STRAVA_RESTRICTION_CARD_ID}`}
                aria-label={say("sidebar.sync.restriction.fixLabel", {
                  restrictionLabel: restrictionLabel ?? "",
                })}
                className="pointer-events-auto mt-px flex w-full min-w-0 flex-wrap items-center gap-x-1 text-xs no-underline"
                data-sync-restriction=""
                onClick={() => {
                  setActiveView("settings");
                  requestTrainingRestrictionFocus();
                  focusTrainingRestrictionIfPresent(
                    document.getElementById(STRAVA_RESTRICTION_CARD_ID),
                  );
                }}
              />
            }
            triggerContent={
              <>
                <span className="text-warn-ink">{restrictionLabel}</span>
                <span className="font-sans text-brand underline-offset-2 hover:underline">
                  {say("sidebar.sync.restriction.fixAction")}
                </span>
              </>
            }
          >
            <div className="grid gap-1.5">
              <p className="m-0">
                {say("sidebar.sync.restriction.tooltipBody", {
                  source: "Strava",
                })}
              </p>
              <a
                data-usage="sidebar.sync.strava-help"
                className="font-medium text-brand underline-offset-2 hover:underline"
                href={STRAVA_HELP_HREF}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                  event.stopPropagation();
                  recordUsage({
                    name: "external_link_opened",
                    properties: { target: "strava-help" },
                  });
                }}
              >
                {say("settings.athlete.restriction.helpAction")}
              </a>
            </div>
          </InfoTooltip>
        )}
        {signInNeeded ? (
          <button
            data-usage="sidebar.sync.sign-in"
            type="button"
            className="pointer-events-auto mt-px block cursor-pointer border-0 bg-transparent p-0 text-left font-sans text-xs text-brand underline-offset-2 hover:underline disabled:cursor-default disabled:text-ink-3 disabled:no-underline"
            {...(pastedKey ? { "data-sync-sign-in": "" } : { "data-sync-sign-in-again": "" })}
            disabled={setupBusy}
            onClick={requestIntervalsSignIn}
          >
            {say(pastedKey ? "sidebar.sync.action.signIn" : "sidebar.sync.action.signInAgain")}
          </button>
        ) : action === null ? null : (
          <span
            className="mt-px block whitespace-normal text-xs text-ink-2"
            data-sync-action=""
            aria-hidden="true"
          >
            {action}
          </span>
        )}
      </span>
    </div>
  );
}

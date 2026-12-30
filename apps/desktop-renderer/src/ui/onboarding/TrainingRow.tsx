import type { Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { Button, InfoTooltip } from "@enduragent/ui";
import {
  onboardingCredentialMutationActive,
  type OnboardingActions,
  type OnboardingSurfaceState,
} from "../../onboarding/controller";
import { setupStatusKnown } from "../../onboarding/status-read";
import { errorSection } from "../../onboarding/lanes";
import {
  credentialChangesBlocked,
  repairRequiredCredential,
} from "../../settings/credential-controller";
import { settingsMutationActive } from "../../state/settings-slice";
import { useEnduragentStore } from "../../state/store";
import { intervalsPastedKeyRetired } from "../../state/sync-slice";
import {
  COACH_SETUP_COPY,
  IMPORT_FILES_LABEL,
  INTERVALS_PANEL_HINT,
  RETRY_SAVED_KEYS_LABEL,
  SETUP_ROW_CHECKING_SUBTITLE,
  TRAINING_CANCEL_LABEL,
  TRAINING_CANCEL_SIGN_IN_LABEL,
  TRAINING_CONNECT_TITLE,
  TRAINING_LEGACY_KEY_COPY,
  TRAINING_REOPEN_SIGN_IN_LABEL,
  TRAINING_ROW_SUBTITLES,
  TRAINING_ROW_TITLE,
  TRAINING_ROW_TOOLTIP,
  TRAINING_SIGN_IN_AGAIN_LABEL,
  TRAINING_SIGN_IN_AGAIN_TITLE,
  TRAINING_SIGN_IN_LABEL,
  TRAINING_SIGN_IN_SHORT_LABEL,
  TRAINING_SIGN_IN_PHASE_COPY,
  TRAINING_TRIGGER_LABELS,
  trainingConnectedAsSubtitle,
} from "./copy";
import { IntervalsDisclosure } from "./IntervalsDisclosure";
import { useIntervalsRecovery } from "./intervals-recovery";
import {
  CredentialDeleteButton,
  CredentialDeleteConfirmation,
} from "../settings/CredentialsSection";
import { placementId, SETUP_LINK_BUTTON, type SetupPlacement } from "./SetupCard";
import { SetupError, SetupRow, SetupSubPanel, type SetupRowStatus } from "./SetupRow";
import { followFocus, landFocus } from "../focus-landing";

type TrainingRowState =
  | "checking"
  | "missing"
  | "saved-rides"
  | "connected"
  | "completing"
  | "not-working"
  | "rejected"
  | "pasted-key";

type TrainingRowAction = "connect" | "disconnect" | "sign-in-again" | "sign-in";

const TRAINING_ROW_STATES: Readonly<
  Record<
    TrainingRowState,
    {
      readonly disc: SetupRowStatus;
      readonly subtitle: Message;
      readonly actions: readonly TrainingRowAction[];
    }
  >
> = {
  checking: { disc: "none", subtitle: SETUP_ROW_CHECKING_SUBTITLE, actions: [] },
  missing: { disc: "pending", subtitle: TRAINING_ROW_SUBTITLES.missing, actions: ["connect"] },
  "saved-rides": {
    disc: "ready",
    subtitle: TRAINING_ROW_SUBTITLES.savedRides,
    actions: ["connect"],
  },
  connected: {
    disc: "ready",
    subtitle: TRAINING_ROW_SUBTITLES.connected,
    actions: ["disconnect"],
  },
  completing: {
    disc: "none",
    subtitle: TRAINING_SIGN_IN_PHASE_COPY["completing-sign-in"].status,
    actions: ["disconnect"],
  },
  "not-working": {
    disc: "attention",
    subtitle: TRAINING_ROW_SUBTITLES.notWorking,
    actions: ["disconnect"],
  },
  rejected: {
    disc: "attention",
    subtitle: TRAINING_ROW_SUBTITLES.rejected,
    actions: ["disconnect", "sign-in-again"],
  },
  "pasted-key": {
    disc: "attention",
    subtitle: TRAINING_ROW_SUBTITLES.legacyKey,
    actions: ["disconnect", "sign-in"],
  },
};

const PANEL_COPY: Readonly<
  Record<"connect" | "rejected" | "pasted-key", { readonly title: Message; readonly hint: Message }>
> = {
  connect: { title: TRAINING_CONNECT_TITLE, hint: INTERVALS_PANEL_HINT },
  rejected: { title: TRAINING_SIGN_IN_AGAIN_TITLE, hint: INTERVALS_PANEL_HINT },
  "pasted-key": TRAINING_LEGACY_KEY_COPY,
};

function trainingRowState(input: {
  readonly statusKnown: boolean;
  readonly connected: boolean;
  readonly signInWorking: boolean;
  readonly signInWaiting: boolean;
  readonly rejected: boolean;
  readonly pastedKey: boolean;
  readonly trainingDataReady: boolean;
}): TrainingRowState {
  if (!input.statusKnown) return "checking";
  if (input.signInWaiting) return "completing";
  if (input.pastedKey) return "pasted-key";
  if (input.rejected) return "rejected";
  if (input.connected) return input.signInWorking ? "connected" : "not-working";
  return input.trainingDataReady ? "saved-rides" : "missing";
}

export function TrainingRow(props: {
  readonly surface: OnboardingSurfaceState;
  readonly actions: OnboardingActions | null;
  readonly placement: SetupPlacement;
}): ReactElement {
  const { say } = usePhrasebook();
  const { surface, actions, placement } = props;
  const coach = placement === "coach";
  const wizard = surface.wizard;
  const busy = wizard.busy;
  const credentialSettings = useEnduragentStore((state) => state.settings.credentials);
  const credentialPort = useEnduragentStore((state) => state.settingsPorts?.credentials ?? null);
  const settingsMutating = useEnduragentStore((state) => settingsMutationActive(state.settings));
  const repairRequired = repairRequiredCredential(credentialSettings) !== null;
  const controlsDisabled =
    onboardingCredentialMutationActive(surface) ||
    credentialChangesBlocked(credentialSettings, settingsMutating);
  const recovery = useIntervalsRecovery(surface);
  const { connected, rejected, retrySavedKeysShown: retryable } = recovery;
  const pastedKey = useEnduragentStore(intervalsPastedKeyRetired) && connected;
  const signInRequested = useEnduragentStore((state) => state.intervalsSignInRequested);
  const consumeSignInRequest = useEnduragentStore((state) => state.consumeIntervalsSignInRequest);
  const signInWorking = wizard.credentialRuntimeStatus["intervals-icu"] === "active";
  const signInPhase = surface.intervalsSignIn.phase;
  const phaseCopy = signInPhase === "idle" ? null : TRAINING_SIGN_IN_PHASE_COPY[signInPhase];
  const athleteName = surface.intervalsSignIn.athleteName;
  const ownsError = errorSection(wizard.fixedError, surface.lastCommit) === "training";
  const [openRequested, setOpen] = useState(false);
  const [signInAgainRequested, setSignInAgainRequested] = useState(false);
  const [headingFocusRequests, setHeadingFocusRequests] = useState(0);
  const open = openRequested || signInPhase !== "idle";
  const [connectPhase, setConnectPhase] = useState<"idle" | "connecting">("idle");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeadingAfterOpen = useRef<"delete" | "trigger" | null>(null);
  const panelId = placementId("onboarding-training-panel", placement);
  const signInPanelOpen =
    (!connected || rejected || pastedKey || signInAgainRequested) && open && !repairRequired;
  const credentialFocus = "focus" in credentialSettings ? credentialSettings.focus : null;

  const closePanel = (): void => {
    setOpen(false);
    setSignInAgainRequested(false);
  };

  useEffect(() => {
    if (connectPhase === "idle" || busy || surface.lastCommit !== "training") return;
    if (connected) {
      setOpen(false);
      setSignInAgainRequested(false);
      const back = (
        rejected || pastedKey ? triggerRef : !signInWorking && retryable ? retryRef : deleteRef
      ).current;
      followFocus(back, back?.closest("[data-setup-row]") ?? null);
    }
    setConnectPhase("idle");
  }, [
    busy,
    connected,
    connectPhase,
    pastedKey,
    rejected,
    retryable,
    signInWorking,
    surface.lastCommit,
  ]);

  useEffect(() => {
    if (!repairRequired) return;
    setOpen(false);
    setSignInAgainRequested(false);
    setConnectPhase("idle");
  }, [repairRequired]);

  useLayoutEffect(() => {
    if (!signInRequested) return;
    consumeSignInRequest();
    if (repairRequired) return;
    focusHeadingAfterOpen.current = "trigger";
    setSignInAgainRequested(true);
    setOpen(true);
    setHeadingFocusRequests((count) => count + 1);
  }, [consumeSignInRequest, repairRequired, signInRequested]);

  useLayoutEffect(() => {
    if (connected || credentialFocus?.target !== "setup-open") return;
    focusHeadingAfterOpen.current = "delete";
    setOpen(true);
  }, [connected, credentialFocus]);

  useLayoutEffect(() => {
    const reason = focusHeadingAfterOpen.current;
    if (!open || reason === null) return;
    followFocus(headingRef.current, document.getElementById(panelId));
    if (reason === "delete") {
      if (credentialPort === null) return;
      credentialPort.setupOpened();
    }
    focusHeadingAfterOpen.current = null;
  }, [credentialPort, headingFocusRequests, open]);

  const rowState = trainingRowState({
    statusKnown: setupStatusKnown(surface),
    connected,
    signInWorking,
    signInWaiting: recovery.waiting,
    rejected,
    pastedKey,
    trainingDataReady: surface.readiness.trainingData,
  });
  const panelCopy =
    PANEL_COPY[
      pastedKey
        ? "pasted-key"
        : rejected || (connected && signInAgainRequested)
          ? "rejected"
          : "connect"
    ];
  const row = TRAINING_ROW_STATES[rowState];
  const subtitle = say(
    coach && rowState === "missing"
      ? COACH_SETUP_COPY.trainingSubtitle
      : rowState === "connected" && athleteName !== null
        ? trainingConnectedAsSubtitle(athleteName)
        : row.subtitle,
  );

  const connect = (): void => {
    if (actions === null || controlsDisabled) return;
    setConnectPhase("connecting");
    actions.connectTrainingData();
  };

  const togglePanel = (): void => {
    if (open) {
      closePanel();
      return;
    }
    focusHeadingAfterOpen.current = "trigger";
    setOpen(true);
  };

  const actionButton = (action: TrainingRowAction): ReactElement => {
    switch (action) {
      case "disconnect":
        return <CredentialDeleteButton credential="intervals-icu" buttonRef={deleteRef} />;
      case "sign-in-again":
      case "sign-in":
        return (
          <Button
            ref={triggerRef}
            type="button"
            data-setup-trigger="training"
            data-usage="setup.intervals.open-sign-in"
            variant="default"
            size="sm"
            disabled={controlsDisabled}
            aria-expanded={open}
            {...(open ? { "aria-controls": panelId } : {})}
            onClick={togglePanel}
          >
            {say(
              action === "sign-in" ? TRAINING_SIGN_IN_SHORT_LABEL : TRAINING_SIGN_IN_AGAIN_LABEL,
            )}
          </Button>
        );
      case "connect":
        return (
          <Button
            ref={triggerRef}
            type="button"
            data-setup-trigger="training"
            data-usage="setup.intervals.connect"
            variant="outline"
            size="sm"
            disabled={controlsDisabled}
            aria-expanded={open}
            {...(coach ? {} : { "aria-label": say(TRAINING_TRIGGER_LABELS.disconnected) })}
            {...(open ? { "aria-controls": panelId } : {})}
            onClick={togglePanel}
          >
            {coach ? say(COACH_SETUP_COPY.connectIntervals) : say("setup.training.connect")}
          </Button>
        );
    }
  };
  const rowActions = row.actions.map((action) => (
    <Fragment key={action}>{actionButton(action)}</Fragment>
  ));
  if (coach && rowState === "missing") {
    rowActions.push(
      <Button
        key="import"
        data-usage="setup.rides.import"
        type="button"
        variant="ghost"
        size="sm"
        disabled={controlsDisabled}
        onClick={() => actions?.chooseImportFiles()}
      >
        {say(COACH_SETUP_COPY.importFiles)}
      </Button>,
    );
  }

  return (
    <>
      <SetupRow
        id="training"
        placement={placement}
        status={row.disc}
        title={coach ? say(COACH_SETUP_COPY.trainingTitle) : TRAINING_ROW_TITLE}
        {...(coach ? { badge: say(COACH_SETUP_COPY.optional) } : {})}
        subtitle={subtitle}
        {...(coach
          ? {}
          : {
              info: (
                <InfoTooltip
                  label={say(TRAINING_ROW_TOOLTIP.label)}
                  title={TRAINING_ROW_TOOLTIP.lead}
                >
                  {say(TRAINING_ROW_TOOLTIP.body)}
                </InfoTooltip>
              ),
            })}
        trailing={
          coach ? (
            rowActions.length === 0 ? null : (
              rowActions
            )
          ) : rowActions.length > 1 ? (
            <div className="flex flex-wrap items-center justify-end gap-2">{rowActions}</div>
          ) : (
            rowActions
          )
        }
      />
      <CredentialDeleteConfirmation credential="intervals-icu" />
      {signInPanelOpen ? (
        <SetupSubPanel name="training" id={panelId} placement={placement}>
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="m-0 text-sm font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-ink"
          >
            {say(panelCopy.title)}
          </h3>
          <p className="mt-1 mb-0 text-xs text-ink-2">
            {say(phaseCopy === null ? panelCopy.hint : phaseCopy.hint)}
          </p>
          <IntervalsDisclosure />
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-7 gap-y-3">
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {signInPhase === "idle" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={controlsDisabled}
                  data-usage="setup.intervals.close-panel"
                  aria-label={say(TRAINING_CANCEL_LABEL)}
                  onClick={() => {
                    closePanel();
                    const back = triggerRef.current ?? deleteRef.current;
                    landFocus(back);
                  }}
                >
                  {say("common.cancel")}
                </Button>
              ) : null}
              {signInPhase === "waiting-for-browser" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-usage="setup.intervals.cancel-sign-in"
                  disabled={actions === null}
                  onClick={() => actions?.cancelIntervalsSignIn()}
                >
                  {say(TRAINING_CANCEL_SIGN_IN_LABEL)}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="default"
                size="sm"
                data-usage="setup.intervals.sign-in"
                disabled={controlsDisabled}
                onClick={connect}
              >
                {say(phaseCopy === null ? TRAINING_SIGN_IN_LABEL : phaseCopy.status)}
              </Button>
            </div>
          </div>
          {signInPhase === "idle" && !coach ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              className={SETUP_LINK_BUTTON}
              data-usage="setup.rides.import"
              disabled={controlsDisabled}
              onClick={() => {
                actions?.chooseImportFiles();
              }}
            >
              {say(IMPORT_FILES_LABEL)}
            </Button>
          ) : null}
          {signInPhase === "waiting-for-browser" ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              className={SETUP_LINK_BUTTON}
              data-usage="setup.intervals.reopen-sign-in"
              disabled={actions === null}
              onClick={() => actions?.reopenIntervalsSignIn()}
            >
              {say(TRAINING_REOPEN_SIGN_IN_LABEL)}
            </Button>
          ) : null}
          <SetupError surface={surface} section="training" placement={placement} />
        </SetupSubPanel>
      ) : null}
      {connected && !signInPanelOpen && (retryable || ownsError) ? (
        <SetupSubPanel name="training-recovery" placement={placement}>
          {retryable ? (
            <Button
              ref={retryRef}
              data-usage="setup.intervals.retry-saved"
              type="button"
              variant="link"
              size="sm"
              className={SETUP_LINK_BUTTON}
              disabled={controlsDisabled}
              onClick={() => {
                if (actions === null) return;
                setConnectPhase("connecting");
                actions.retrySavedKeys();
              }}
            >
              {say(RETRY_SAVED_KEYS_LABEL)}
            </Button>
          ) : null}
          <SetupError surface={surface} section="training" placement={placement} />
        </SetupSubPanel>
      ) : null}
      {!connected && !open && ownsError ? (
        <SetupSubPanel name="training-error" placement={placement}>
          <SetupError surface={surface} section="training" placement={placement} />
        </SetupSubPanel>
      ) : null}
    </>
  );
}

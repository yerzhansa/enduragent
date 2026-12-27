import { providerLabelMessage } from "../settings/copy";
import {
  aiRowMessageCopy,
  chatGptPanelMessages,
  claudeCliIdentityMessage,
  claudeCliNoteMessage,
} from "./copy";
import { msg } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { isKeylessProvider } from "@enduragent/coach-contract";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Button, InfoTooltip } from "@enduragent/ui";
import {
  DESKTOP_CREDENTIAL_SLOTS,
  ONBOARDING_LLM_PROVIDER_LABELS,
} from "../../onboarding/constants";
import {
  setupStatusKnown,
  type OnboardingActions,
  type OnboardingSurfaceState,
} from "../../onboarding/controller";
import { chatGptReady, chatGptSignedIn, chatGptUiPhase } from "../../onboarding/machine";
import { setupOperationRunning } from "../../onboarding/setup-operation";
import {
  apiKeyProviders,
  errorSection,
  idleAiProvider,
  laneForProvider,
  offeredLanes,
  type SetupLane,
} from "../../onboarding/lanes";
import { llmSelectionFromDraft, type LlmSelectionDraft } from "../../onboarding/selection";
import {
  credentialChangesBlocked,
  repairRequiredCredential,
} from "../../settings/credential-controller";
import {
  nonTelegramSettingsMutationActive,
  settingsMutationActive,
} from "../../state/settings-slice";
import { coachSetup, coachSignIn as signInInFlight } from "../../state/onboarding-slice";
import { freeCoachOffered } from "../../state/free-coach-slice";
import { freeCoachView } from "../../free-coach/view";
import { FreeCoachChoice } from "../free-coach/FreeCoachChoice";
import { FreeCoachRow, useFreeCoachRowShown } from "../free-coach/FreeCoachRow";
import { focusDropped, freeCoachFocusTarget, returnFocusWhenReady } from "../free-coach/row-focus";
import { FREE_COACH_COPY } from "../free-coach/copy";
import { freeCoachSignInResult, SignInStatus } from "../free-coach/SignInStatus";
import { useEnduragentStore } from "../../state/store";
import { recordUsage } from "../../usage-events/record";
import { aiCheckRow } from "./ai-check-row";
import { useCoachProviderName } from "./CoachSetupTimeline";
import {
  AI_PANEL_ANNOUNCEMENTS,
  aiRowTooltipCopy,
  CHATGPT_CANCEL_LABEL,
  CHATGPT_CANCEL_SIGN_IN_LABEL,
  CHATGPT_PANEL_HINT,
  CHATGPT_REFUSAL_COPY,
  COACH_SETUP_COPY,
  SIGN_IN_PROVIDER_NAMES,
  SETUP_ROW_CHECKING_SUBTITLE,
} from "./copy";
import { AiLaneMenu } from "./AiLaneMenu";
import { ApiKeyPanel } from "./ApiKeyPanel";
import { OpenRouterPanel, openRouterPanelState } from "./OpenRouterPanel";
import {
  CredentialDeleteButton,
  CredentialDeleteConfirmation,
  SETUP_CREDENTIAL_EDIT_EVENT,
  desktopCredentialId,
  type SetupCredentialEditDetail,
} from "../settings/CredentialsSection";
import { CoachAiPicker, claudeCliFound, coachAiOptions, type CoachAiOption } from "./CoachAiPicker";
import { placementId, type SetupPlacement } from "./SetupCard";
import { SetupError, setupErrorId, SetupRow, SetupSubPanel } from "./SetupRow";
import { followFocus, landFocus } from "../focus-landing";

export function AiRow(props: {
  readonly surface: OnboardingSurfaceState;
  readonly actions: OnboardingActions | null;
  readonly placement: SetupPlacement;
}): ReactElement {
  const { say } = usePhrasebook();
  const { surface, actions, placement } = props;
  const coach = placement === "coach";
  const wizard = surface.wizard;
  const configuration = surface.configuration;
  const draft = surface.draft;
  const busy = wizard.busy;
  const credentialSettings = useEnduragentStore((state) => state.settings.credentials);
  const freeCoachShown = useEnduragentStore(freeCoachOffered);
  const freeCoach = useEnduragentStore(freeCoachView);
  const freeCoachResult = freeCoachShown ? freeCoachSignInResult(freeCoach) : null;
  const freeCoachWaiting = freeCoachResult?.kind === "waiting";
  const freeCoachRowShown = useFreeCoachRowShown() && props.placement === "settings";
  const tooltip = aiRowTooltipCopy(freeCoachShown);
  const settingsMutating = useEnduragentStore((state) =>
    props.placement === "settings"
      ? settingsMutationActive(state.settings)
      : nonTelegramSettingsMutationActive(state.settings),
  );
  const repairRequired = repairRequiredCredential(credentialSettings) !== null;
  const setupBlocked =
    surface.loading ||
    surface.loadUnavailable ||
    credentialChangesBlocked(credentialSettings, settingsMutating);
  const controlsDisabled = setupBlocked || setupOperationRunning(surface);
  const openRouterControlsDisabled =
    setupBlocked || setupOperationRunning(surface, "openrouter-sign-in");
  const provider = draft?.provider.provider ?? null;
  const parsedDraft = llmSelectionFromDraft(draft ?? undefined);
  const chatGptIsReady = chatGptReady(wizard);
  const idleProvider = idleAiProvider({
    activeProvider: configuration?.active?.provider,
    activeProviderReady: surface.readiness.provider,
    chatGptReady: chatGptIsReady,
  });
  const activeLane = laneForProvider(provider);
  const [picked, setPicked] = useState<SetupLane | null>(null);
  const [restoreDraft, setRestoreDraft] = useState<LlmSelectionDraft | null>(null);
  const [panelLane, setPanelLane] = useState<SetupLane | null>(null);
  const [operation, setOperation] = useState<"provider-requested" | "provider-running" | null>(
    null,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const focusChooseAi = useRef(false);
  const focusCardTitle = useRef(false);
  const coachChooser = useEnduragentStore((state) => coachSetup(state).chooser);
  const replyChooses = coach && coachChooser === "ai-needed-card";
  const replySignIn = replyChooses ? signInInFlight(surface) : null;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const waitedForGoogle = useRef(false);
  const rowWasShown = useRef(false);
  const draftIsActive =
    surface.readiness.provider &&
    parsedDraft.error === null &&
    configuration?.active?.provider === parsedDraft.selection.provider &&
    configuration.active.model === parsedDraft.selection.model;
  const activeProviderOutsideCatalogue =
    configuration?.active !== null &&
    configuration?.active !== undefined &&
    !configuration.providers.some((entry) => entry.provider === configuration.active?.provider);
  const showsActiveProviderOutsideCatalogue =
    surface.readiness.provider && activeProviderOutsideCatalogue && picked === null;
  const idleProviderReady =
    idleProvider !== null &&
    ((surface.readiness.provider && configuration?.active?.provider === idleProvider) ||
      (idleProvider === "openai-codex" && chatGptIsReady));
  const ready =
    draftIsActive || showsActiveProviderOutsideCatalogue || (picked === null && idleProviderReady);
  const chatGptPhase = chatGptUiPhase(wizard);
  const chatGptStored = chatGptSignedIn(wizard);
  const chatGptOnFile = wizard.chatGptCredentialState !== "absent";
  const chatGptLoginPending =
    chatGptPhase === "waiting-for-browser" || chatGptPhase === "completing-sign-in";
  const openRouter = surface.openRouter;
  const sending = useEnduragentStore((state) => state.coachChat.state?.sending);
  const aiCheck = useEnduragentStore((state) => state.coachChat.state?.aiCheck);
  const providerName = useCoachProviderName();
  const openRouterStored = wizard.credentialStatus.openrouter === "configured";
  const previousOpenRouterPhase = useRef(openRouter.signIn.phase);
  const closePanel = (): void => {
    actions?.openRouter.dismiss();
    setPickerOpen(false);
    setPanelLane(null);
    setPicked(null);
    setRestoreDraft(null);
  };

  useEffect(() => {
    if (operation === "provider-requested") {
      const ownsStart = surface.lastCommit === "provider";
      if (busy && ownsStart) {
        setOperation("provider-running");
      } else if (!busy) {
        setOperation(null);
      }
      return;
    }
    if (operation !== null && !busy) {
      const succeeded = wizard.fixedError === null && operation === "provider-running" && ready;
      if (succeeded) closePanel();
      setOperation(null);
    }
  }, [busy, operation, ready, surface.lastCommit, wizard.fixedError]);

  useEffect(() => {
    if (chatGptPhase === "ready" && panelLane === "openai-codex") closePanel();
  }, [chatGptPhase, panelLane]);

  useEffect(() => {
    const previous = previousOpenRouterPhase.current;
    previousOpenRouterPhase.current = openRouter.signIn.phase;
    const settled = previous === "completing-sign-in" || previous === "failed";
    if (openRouter.signIn.phase === "idle" && settled && ready) closePanel();
  }, [openRouter.signIn.phase, ready]);

  useEffect(() => {
    const trigger = triggerRef.current;
    if (trigger === null) return;
    const editCredential = (event: Event): void => {
      const credential = (event as CustomEvent<SetupCredentialEditDetail>).detail?.credential;
      if (controlsDisabled || credential === undefined) {
        return;
      }
      const next = configuration?.providers.find((entry) => entry.provider === credential);
      const nextLane = laneForProvider(next?.provider);
      if (next === undefined || nextLane === null) return;
      if (panelLane === null) setRestoreDraft(draft === null ? null : { ...draft });
      actions?.selectProvider(next.provider);
      setPicked(nextLane);
      setPanelLane(nextLane);
    };
    trigger.addEventListener(SETUP_CREDENTIAL_EDIT_EVENT, editCredential);
    return () => trigger.removeEventListener(SETUP_CREDENTIAL_EDIT_EVENT, editCredential);
  }, [
    actions,
    configuration,
    controlsDisabled,
    credentialSettings,
    draft,
    freeCoachRowShown,
    panelLane,
  ]);

  const activeProviderStored =
    (provider !== null &&
      isKeylessProvider(provider) &&
      provider !== "codex-agent" &&
      (provider !== "openai-codex" || chatGptOnFile)) ||
    DESKTOP_CREDENTIAL_SLOTS.some(
      (slot) => slot === provider && wizard.credentialStatus[slot] === "configured",
    );
  const hasActiveSelection = configuration?.active?.provider === provider && activeProviderStored;
  const lane =
    picked ??
    (showsActiveProviderOutsideCatalogue
      ? null
      : draftIsActive || hasActiveSelection
        ? activeLane
        : laneForProvider(idleProvider));
  const primaryCredential = desktopCredentialId(
    picked !== null
      ? configuration?.active?.provider === provider
        ? provider
        : null
      : idleProvider,
  );
  const autoChatGptPanel =
    panelLane === null && provider === "openai-codex" && chatGptOnFile && !chatGptIsReady;
  const openRouterConnected = ready && lane === "openrouter";
  const autoOpenRouterPanel =
    panelLane === null &&
    lane === "openrouter" &&
    (openRouter.signIn.phase !== "idle" ||
      (openRouterConnected && openRouter.credit === "never-paid"));
  const coachSignIn =
    !coach || panelLane !== null
      ? null
      : openRouter.signIn.phase !== "idle"
        ? "openrouter"
        : chatGptLoginPending || wizard.chatGptRuntimeState === "activating"
          ? "chatgpt"
          : null;
  const panel =
    repairRequired || replyChooses
      ? null
      : (panelLane === "openai-codex" && chatGptPhase !== "ready") ||
          autoChatGptPanel ||
          coachSignIn === "chatgpt"
        ? "chatgpt"
        : panelLane === "openrouter" || autoOpenRouterPanel || coachSignIn === "openrouter"
          ? "openrouter"
          : panelLane === "api-key"
            ? "api-key"
            : null;
  const lanes = offeredLanes(configuration, wizard, lane, freeCoachShown);
  const note = claudeCliNoteMessage(configuration, wizard, lane);
  const statusKnown = setupStatusKnown(surface);
  const identityMessage =
    wizard.claudeCliIdentity === null ? null : claudeCliIdentityMessage(wizard.claudeCliIdentity);
  const providerLabel = (value: string): string => {
    const message = providerLabelMessage(value);
    return message === null ? value : say(message);
  };
  const outsideCatalogue = showsActiveProviderOutsideCatalogue ? configuration.active : null;
  const copy = !statusKnown
    ? { title: msg("setup.ai.title"), subtitle: SETUP_ROW_CHECKING_SUBTITLE }
    : outsideCatalogue !== null
      ? {
          title: providerLabel(ONBOARDING_LLM_PROVIDER_LABELS[outsideCatalogue.provider]),
          subtitle: msg("setup.ai.connected"),
        }
      : aiRowMessageCopy(
          lane,
          wizard,
          ready,
          identityMessage === null ? wizard.claudeCliIdentity : say(identityMessage),
          openRouter,
          freeCoachShown,
        );
  const hasDisplayedProvider = lane !== null || showsActiveProviderOutsideCatalogue;
  const checked =
    ready && picked === null && panel === null
      ? aiCheckRow(sending, aiCheck, configuration?.active?.provider ?? null, providerName)
      : null;
  const keyProviders = apiKeyProviders(configuration);
  const keySlot = DESKTOP_CREDENTIAL_SLOTS.find((slot) => slot === draft?.provider.provider);
  const ownsError = errorSection(wizard.fixedError, surface.lastCommit) === "provider";
  const describedBy = ownsError ? setupErrorId(placement) : undefined;

  const providerForLane = (next: SetupLane): string | null => {
    if (next !== "api-key") return next;
    if (keyProviders.some((entry) => entry.provider === provider)) return provider;
    const anthropic = keyProviders.find((entry) => entry.provider === "anthropic");
    return (anthropic ?? keyProviders[0])?.provider ?? null;
  };

  const laneChosen = (next: SetupLane): void => {
    if (actions === null || (ready && next === lane)) return;
    recordUsage({
      name: "ai_lane_chosen",
      properties: { lane: next, from: coach ? "setup-card" : "settings" },
    });
  };

  const choose = (next: SetupLane): void => {
    laneChosen(next);
    if (next !== "openrouter") actions?.openRouter.dismiss();
    const reactivatesOpenRouter = next === "openrouter" && lane !== next && openRouterStored;
    const opensPanel =
      next === "api-key" ||
      (next === "openai-codex" && !chatGptIsReady) ||
      (next === "openrouter" && !reactivatesOpenRouter);
    if (opensPanel && panelLane === null) {
      setRestoreDraft(draft === null ? null : { ...draft });
    } else if (!opensPanel) {
      setRestoreDraft(null);
    }
    const target = providerForLane(next);
    const switchesLane = next !== lane;
    if (switchesLane) setPicked(next);
    const canActivateKeylessLane =
      isKeylessProvider(next) && (next !== "openai-codex" || chatGptStored);
    const reactivatesCurrentKeylessProvider =
      target === provider && !ready && canActivateKeylessLane;
    if (
      target !== null &&
      ((switchesLane && target !== provider) || reactivatesCurrentKeylessProvider) &&
      actions !== null
    ) {
      if (canActivateKeylessLane && next !== "openai-codex") {
        setOperation("provider-requested");
      }
      actions.selectProvider(target);
    }
    setPanelLane(opensPanel ? next : null);
    if (reactivatesOpenRouter) save();
  };

  const pasteKeyInstead = (): void => {
    laneChosen("api-key");
    actions?.selectProvider("openrouter");
    setPicked("api-key");
    setPanelLane("api-key");
  };

  const restoreAndClose = (): void => {
    if (restoreDraft !== null) {
      actions?.selectProvider(restoreDraft.provider.provider);
      actions?.selectModel(restoreDraft.modelChoice);
      actions?.setCustomModel(restoreDraft.customModel);
      actions?.setEndpointMode(restoreDraft.endpointMode);
      actions?.setCustomEndpoint(restoreDraft.customEndpoint);
    }
    closePanel();
  };

  const revert = (restoreFocus = true): void => {
    restoreAndClose();
    if (restoreFocus) landFocus(triggerRef.current);
  };

  useEffect(() => {
    if (repairRequired) restoreAndClose();
  }, [actions, repairRequired, restoreDraft]);

  const save = (): void => {
    if (actions === null || controlsDisabled) return;
    setOperation("provider-requested");
    actions.saveModelKey();
  };

  const login = (): void => {
    if (actions === null || controlsDisabled) return;
    actions.startChatGptLogin();
  };

  const useCoachAi = (option: CoachAiOption): void => {
    if (actions === null || controlsDisabled) return;
    setPickerOpen(false);
    focusCardTitle.current = true;
    choose(option);
    if (option === "openrouter") actions.openRouter.start();
    else if (option === "openai-codex" && !chatGptIsReady) actions.startChatGptLogin();
  };

  const coachOptions = coachAiOptions({
    offered: lanes,
    claudeFound: claudeCliFound(wizard.claudeCliState),
  });
  const shownPanel = panel ?? (coach && pickerOpen && !replyChooses ? "picker" : null);
  const pickerRequested = useEnduragentStore(
    (state) => coach && state.coachAiChooserRequested && coachSetup(state).chooser === "setup-row",
  );
  const consumePickerRequest = useEnduragentStore((state) => state.consumeCoachAiChooserRequest);

  useEffect(() => {
    if (!pickerRequested || !statusKnown) return;
    consumePickerRequest();
    if (controlsDisabled) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    actions?.detectClaudeCli();
    setPickerOpen(true);
  }, [pickerRequested, statusKnown]);

  useEffect(() => {
    const waitEnded = waitedForGoogle.current && !freeCoachWaiting;
    const rowGone = rowWasShown.current && !freeCoachRowShown;
    waitedForGoogle.current = freeCoachWaiting;
    rowWasShown.current = freeCoachRowShown;
    if (!(waitEnded || rowGone) || !focusDropped()) return;
    const heading =
      rowGone && placement === "settings" ? placementId("setup-panel-title", placement) : null;
    return returnFocusWhenReady(
      () => freeCoachFocusTarget(coach, freeCoachRowShown, triggerRef.current),
      () => (heading === null ? null : document.getElementById(heading)),
    );
  }, [coach, freeCoachRowShown, freeCoachWaiting]);

  useEffect(() => {
    if (focusChooseAi.current && shownPanel === null) followFocus(triggerRef.current);
    if (focusCardTitle.current && shownPanel !== "picker") {
      followFocus(document.getElementById(placementId("setup-panel-title", placement)));
    }
    focusChooseAi.current = false;
    focusCardTitle.current = false;
  }, [placement, shownPanel]);

  const chatGptPanel = chatGptPanelMessages(chatGptPhase, chatGptStored && !chatGptIsReady);
  const chatGptProblem = chatGptPhase === "activation-failed" || chatGptPhase === "sign-in-expired";

  return (
    <>
      {freeCoachRowShown ? (
        <FreeCoachRow
          switchAi={({ disabled }) => (
            <AiLaneMenu
              triggerRef={triggerRef}
              disabled={disabled || controlsDisabled}
              providerShown
              lane="free-coach"
              lanes={lanes}
              note={note}
              label={FREE_COACH_COPY.switchAi}
              onChoose={choose}
              onRecheckClaudeCli={() => {
                actions?.recheckClaudeCli();
              }}
            />
          )}
        />
      ) : (
        <SetupRow
          id="ai"
          placement={placement}
          status={
            !statusKnown
              ? "none"
              : !ready
                ? "pending"
                : lane === "openrouter" && openRouter.credit === "never-paid"
                  ? "attention"
                  : (checked?.status ?? "ready")
          }
          title={
            coach
              ? say(COACH_SETUP_COPY.aiTitle)
              : typeof copy.title === "string"
                ? copy.title
                : say(copy.title)
          }
          subtitle={
            replyChooses
              ? say(
                  replySignIn === null && !freeCoachWaiting
                    ? COACH_SETUP_COPY.aiChoiceBelow
                    : COACH_SETUP_COPY.aiSigningInBelow(
                        SIGN_IN_PROVIDER_NAMES[replySignIn?.provider ?? "free-coach"],
                      ),
                )
              : coach && statusKnown && !ready
                ? say(
                    freeCoachWaiting
                      ? FREE_COACH_COPY.signingInGoogle
                      : COACH_SETUP_COPY.aiSubtitle,
                  )
                : say(checked?.subtitle ?? copy.subtitle)
          }
          announce={panel === null ? "" : say(AI_PANEL_ANNOUNCEMENTS[panel])}
          {...(coach
            ? {}
            : {
                info: (
                  <InfoTooltip label={say(tooltip.label)} title={say(tooltip.lead)}>
                    {say(tooltip.body)}
                  </InfoTooltip>
                ),
              })}
          trailing={
            !statusKnown ? null : coach ? (
              shownPanel === null && coachChooser === "setup-row" ? (
                <Button
                  ref={triggerRef}
                  type="button"
                  variant="default"
                  size="sm"
                  data-setup-trigger="ai"
                  data-usage="setup.ai.open-picker"
                  disabled={controlsDisabled}
                  onClick={() => {
                    actions?.detectClaudeCli();
                    setPickerOpen(true);
                  }}
                >
                  {say(COACH_SETUP_COPY.chooseAi)}
                </Button>
              ) : null
            ) : (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <AiLaneMenu
                  triggerRef={triggerRef}
                  disabled={controlsDisabled || freeCoachWaiting}
                  providerShown={hasDisplayedProvider}
                  lane={lane}
                  lanes={lanes}
                  note={note}
                  onChoose={choose}
                  onRecheckClaudeCli={() => {
                    actions?.recheckClaudeCli();
                  }}
                />
                {props.placement === "settings" && primaryCredential !== null ? (
                  <CredentialDeleteButton
                    credential={primaryCredential}
                    disabled={freeCoachWaiting}
                  />
                ) : null}
              </div>
            )
          }
        />
      )}
      {props.placement === "settings" && primaryCredential !== null ? (
        <CredentialDeleteConfirmation credential={primaryCredential} />
      ) : null}
      {props.placement === "settings" &&
      freeCoachShown &&
      !(freeCoachRowShown && freeCoachWaiting) ? (
        <SignInStatus
          placement="settings"
          activeProvider={configuration?.active?.provider ?? null}
          returnFocus={() => {
            landFocus(triggerRef.current);
          }}
        />
      ) : null}
      {panel === "chatgpt" ? (
        <SetupSubPanel name="chatgpt" placement={placement}>
          <div className="flex min-w-0 flex-wrap items-center gap-x-7 gap-y-3">
            <span className="min-w-52 flex-1 text-xs leading-normal text-ink-2">
              {say(CHATGPT_PANEL_HINT)}
            </span>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {autoChatGptPanel && !chatGptLoginPending ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-usage={
                    chatGptLoginPending ? "setup.ai.cancel-sign-in" : "setup.ai.close-panel"
                  }
                  disabled={chatGptLoginPending ? surface.loading : controlsDisabled}
                  {...(chatGptLoginPending
                    ? { "aria-label": say(CHATGPT_CANCEL_SIGN_IN_LABEL) }
                    : { "aria-label": say(CHATGPT_CANCEL_LABEL) })}
                  onClick={() => {
                    if (chatGptLoginPending) actions?.cancelChatGptLogin();
                    else revert();
                  }}
                >
                  {chatGptLoginPending ? say(CHATGPT_CANCEL_SIGN_IN_LABEL) : say("common.cancel")}
                </Button>
              )}
              <Button
                type="button"
                variant="default"
                size="sm"
                data-usage={
                  chatGptStored ? "setup.ai.retry-chatgpt-activation" : "setup.ai.sign-in-chatgpt"
                }
                disabled={controlsDisabled}
                onClick={() => {
                  if (chatGptStored) actions?.retryChatGptActivation();
                  else login();
                }}
              >
                {say(chatGptPanel.action)}
              </Button>
            </div>
          </div>
          {chatGptPanel.status === null ? null : (
            <p
              className={`mt-[7px] text-xs ${chatGptProblem ? "text-danger" : "text-ink-2"}`}
              role="status"
              aria-live="polite"
              aria-atomic="true"
              data-chatgpt-phase={chatGptPhase}
            >
              {say(chatGptPanel.status)}
            </p>
          )}
          {wizard.chatGptRefusal !== null ? (
            <p className="mt-[7px] text-xs text-danger" aria-live="polite">
              {say(CHATGPT_REFUSAL_COPY[wizard.chatGptRefusal])}
            </p>
          ) : null}
          <SetupError surface={surface} section="provider" placement={placement} />
        </SetupSubPanel>
      ) : null}
      {shownPanel === "picker" ? (
        <CoachAiPicker
          options={coachOptions}
          apiKeyOffered={lanes.includes("api-key")}
          freeCoach={
            freeCoachShown ? (
              freeCoachResult === null ? (
                <FreeCoachChoice lead disabled={controlsDisabled} />
              ) : (
                <SignInStatus
                  placement="picker"
                  activeProvider={configuration?.active?.provider ?? null}
                />
              )
            ) : null
          }
          freeCoachLeads={freeCoachResult === null}
          disabled={controlsDisabled || freeCoachWaiting}
          onUse={useCoachAi}
          onApiKey={() => {
            focusCardTitle.current = true;
            choose("api-key");
          }}
          onCancel={() => {
            focusChooseAi.current = true;
            setPickerOpen(false);
          }}
        />
      ) : null}
      {panel === "openrouter" ? (
        <OpenRouterPanel
          surface={surface}
          actions={actions}
          placement={placement}
          state={openRouterPanelState(openRouter, {
            connected: openRouterConnected,
            picked: panelLane === "openrouter",
          })}
          controlsDisabled={openRouterControlsDisabled}
          onRevert={() => revert()}
          onPasteKey={pasteKeyInstead}
        />
      ) : null}
      {panel === "api-key" ? (
        <ApiKeyPanel
          surface={surface}
          actions={actions}
          placement={placement}
          keyProviders={keyProviders}
          keySlot={keySlot}
          describedBy={describedBy}
          controlsDisabled={controlsDisabled}
          onSave={save}
          onRevert={() => revert()}
        />
      ) : null}
      {panel === null && ownsError && !replyChooses ? (
        <SetupSubPanel name="ai-error" placement={placement}>
          <SetupError surface={surface} section="provider" placement={placement} />
        </SetupSubPanel>
      ) : null}
    </>
  );
}

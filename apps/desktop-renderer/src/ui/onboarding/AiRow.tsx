import { providerLabelMessage } from "../settings/copy";
import {
  aiRowMessageCopy,
  chatGptPanelMessages,
  claudeCliIdentityMessage,
  claudeCliNoteMessage,
} from "./copy";
import { msg } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Menu } from "@base-ui/react/menu";
import { isKeylessProvider } from "@enduragent/coach-contract";
import { Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Button, buttonVariants, cn, InfoTooltip } from "@enduragent/ui";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@enduragent/ui";
import {
  credentialChangesBlocked,
  repairRequiredCredential,
} from "../../settings/credential-controller";
import {
  nonTelegramSettingsMutationActive,
  settingsMutationActive,
} from "../../state/settings-slice";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import {
  AI_CANCEL_LABEL,
  AI_PANEL_ANNOUNCEMENTS,
  AI_ROW_TOOLTIP,
  AI_SAVE_LABEL,
  AI_TRIGGER_LABELS,
  API_KEY_PANEL_HINT,
  CHATGPT_CANCEL_LABEL,
  CHATGPT_CANCEL_SIGN_IN_LABEL,
  CHATGPT_PANEL_HINT,
  CHATGPT_REFUSAL_COPY,
  CLAUDE_CLI_RECHECK_LABEL,
  COACH_SETUP_COPY,
  ERROR_COPY,
  SETUP_LANE_LABELS,
  SETUP_LANE_MENU_HINTS,
  SETUP_MENU_LABEL,
  SETUP_ROW_CHECKING_SUBTITLE,
} from "./copy";
import { CredentialField } from "./CredentialField";
import { OpenRouterPanel, openRouterPanelState } from "./OpenRouterPanel";
import {
  CredentialDeleteButton,
  CredentialDeleteConfirmation,
  SETUP_CREDENTIAL_EDIT_EVENT,
  desktopCredentialId,
  type SetupCredentialEditDetail,
} from "../settings/CredentialsSection";
import { CoachAiPicker, claudeCliFound, coachAiOptions, type CoachAiOption } from "./CoachAiPicker";
import {
  placementId,
  SETUP_FIELD_CLASS,
  SETUP_HINT_CLASS,
  SETUP_LABEL_CLASS,
  SETUP_SELECT_CLASS,
  type SetupPlacement,
} from "./SetupCard";
import { SetupModelFields } from "./SetupModelFields";
import { SetupError, setupErrorId, SetupRow, SetupSubPanel } from "./SetupRow";

const ENDPOINT_MODE_COPY = [
  ["automatic", msg("setup.ai.endpoint.automatic")],
  ["default", msg("setup.ai.endpoint.default")],
  ["custom", msg("setup.ai.endpoint.custom")],
] as const;

const MENU_ITEM_CLASS =
  "relative flex w-full cursor-pointer items-start rounded-md py-[7px] pr-[29px] pl-[9px] text-left text-ink outline-none data-highlighted:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)]";

const MENU_ACTION_CLASS =
  "mt-1.5 cursor-pointer text-xs font-medium text-ink-2 underline underline-offset-[3px] outline-none data-highlighted:text-ink";

export function AiRow(props: {
  readonly surface: OnboardingSurfaceState;
  readonly actions: OnboardingActions | null;
  readonly placement: SetupPlacement;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const { surface, actions, placement } = props;
  const coach = placement === "coach";
  const wizard = surface.wizard;
  const configuration = surface.configuration;
  const draft = surface.draft;
  const busy = wizard.busy;
  const credentialSettings = useEnduragentStore((state) => state.settings.credentials);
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
  const triggerRef = useRef<HTMLButtonElement>(null);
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
  }, [actions, configuration, controlsDisabled, credentialSettings, draft, panelLane]);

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
  const panel = repairRequired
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
  const lanes = offeredLanes(configuration, wizard, lane);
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
        );
  const hasDisplayedProvider = lane !== null || showsActiveProviderOutsideCatalogue;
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

  const choose = (next: SetupLane): void => {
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
    if (restoreFocus) triggerRef.current?.focus();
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
  const shownPanel = panel ?? (coach && pickerOpen ? "picker" : null);

  useEffect(() => {
    if (focusChooseAi.current && shownPanel === null) triggerRef.current?.focus();
    if (focusCardTitle.current && shownPanel !== "picker") {
      document.getElementById(placementId("setup-panel-title", placement))?.focus();
    }
    focusChooseAi.current = false;
    focusCardTitle.current = false;
  }, [placement, shownPanel]);

  const chatGptPanel = chatGptPanelMessages(chatGptPhase, chatGptStored && !chatGptIsReady);
  const chatGptProblem = chatGptPhase === "activation-failed" || chatGptPhase === "sign-in-expired";

  return (
    <>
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
                : "ready"
        }
        title={
          coach
            ? say(COACH_SETUP_COPY.aiTitle)
            : typeof copy.title === "string"
              ? copy.title
              : say(copy.title)
        }
        subtitle={
          coach && statusKnown && !ready ? say(COACH_SETUP_COPY.aiSubtitle) : say(copy.subtitle)
        }
        announce={panel === null ? "" : say(AI_PANEL_ANNOUNCEMENTS[panel])}
        {...(coach
          ? {}
          : {
              info: (
                <InfoTooltip label={say(AI_ROW_TOOLTIP.label)} title={say(AI_ROW_TOOLTIP.lead)}>
                  {say(AI_ROW_TOOLTIP.body)}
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
              <Menu.Root>
                <Menu.Trigger
                  ref={triggerRef}
                  data-setup-trigger="ai"
                  disabled={controlsDisabled}
                  aria-label={
                    hasDisplayedProvider ? say(AI_TRIGGER_LABELS.set) : say(AI_TRIGGER_LABELS.unset)
                  }
                  className={cn(
                    buttonVariants({
                      variant: hasDisplayedProvider ? "ghost" : "outline",
                      size: "sm",
                    }),
                  )}
                >
                  {hasDisplayedProvider ? say("setup.ai.change") : say("setup.ai.choose")}
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Positioner side="bottom" align="end" sideOffset={6}>
                    <Menu.Popup
                      data-setup-menu="ai"
                      className="w-[262px] rounded-md border border-line-2 bg-surface p-[5px] shadow-elev-3"
                    >
                      <Menu.RadioGroup value={lane}>
                        <Menu.GroupLabel className="px-[9px] pt-1.5 pb-1 text-xs font-medium text-ink-2">
                          {say(SETUP_MENU_LABEL)}
                        </Menu.GroupLabel>
                        {lanes.map((entry) => (
                          <Menu.RadioItem
                            key={entry}
                            value={entry}
                            data-lane={entry}
                            closeOnClick
                            disabled={controlsDisabled}
                            className={MENU_ITEM_CLASS}
                            onClick={() => {
                              choose(entry);
                            }}
                          >
                            <span className="min-w-0 flex-1">
                              <b className="block text-sm font-medium">
                                {entry === "claude-cli" || entry === "openrouter"
                                  ? SETUP_LANE_LABELS[entry]
                                  : say(
                                      entry === "openai-codex"
                                        ? "setup.ai.lane.chatgpt"
                                        : "setup.ai.lane.apiKey",
                                      { chatgpt: "ChatGPT" },
                                    )}
                              </b>
                              <i className="mt-px block text-xs text-ink-2 not-italic">
                                {entry === "api-key"
                                  ? say("setup.ai.laneHint.apiKey", { providers: format.number(9) })
                                  : say(SETUP_LANE_MENU_HINTS[entry])}
                              </i>
                            </span>
                            <span className="absolute top-2 right-[9px] grid size-[15px] place-items-center text-ok">
                              <Menu.RadioItemIndicator>
                                <Check size={11} strokeWidth={3.2} aria-hidden="true" />
                              </Menu.RadioItemIndicator>
                            </span>
                          </Menu.RadioItem>
                        ))}
                      </Menu.RadioGroup>
                      {note === null ? null : (
                        <div className="mt-1 border-t border-line px-[9px] pt-2 pb-1">
                          <p
                            data-setup-note="claude-cli"
                            className="text-xs leading-normal text-ink-2"
                          >
                            {say(note)}
                          </p>
                          <Menu.Item
                            disabled={controlsDisabled}
                            className={MENU_ACTION_CLASS}
                            onClick={() => {
                              actions?.recheckClaudeCli();
                            }}
                          >
                            {say(CLAUDE_CLI_RECHECK_LABEL)}
                          </Menu.Item>
                        </div>
                      )}
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
              {props.placement === "settings" && primaryCredential !== null ? (
                <CredentialDeleteButton credential={primaryCredential} />
              ) : null}
            </div>
          )
        }
      />
      {props.placement === "settings" && primaryCredential !== null ? (
        <CredentialDeleteConfirmation credential={primaryCredential} />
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
          disabled={controlsDisabled}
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
        <SetupSubPanel name="api-key" placement={placement}>
          {configuration === null || draft === null ? (
            <p className="text-sm text-ink-2">{say(ERROR_COPY["configuration-unavailable"])}</p>
          ) : (
            <>
              <label
                className={SETUP_LABEL_CLASS}
                htmlFor={placementId("onboarding-llm-provider", placement)}
              >
                {say("setup.ai.provider")}
              </label>
              <Select
                disabled={controlsDisabled}
                items={keyProviders.map((entry) => ({
                  value: entry.provider,
                  label: providerLabel(ONBOARDING_LLM_PROVIDER_LABELS[entry.provider]),
                }))}
                value={draft.provider.provider}
                onValueChange={(value) => {
                  if (value !== null) actions?.selectProvider(value);
                }}
              >
                <SelectTrigger
                  id={placementId("onboarding-llm-provider", placement)}
                  className={SETUP_SELECT_CLASS}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  {keyProviders.map((entry) => (
                    <SelectItem key={entry.provider} value={entry.provider}>
                      {providerLabel(ONBOARDING_LLM_PROVIDER_LABELS[entry.provider])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {keySlot === undefined ? null : (
                <div className="mt-[11px]">
                  <CredentialField
                    slot={keySlot}
                    placement={placement}
                    label={say("setup.ai.credentialLabel", {
                      provider: providerLabel(
                        ONBOARDING_LLM_PROVIDER_LABELS[draft.provider.provider],
                      ),
                    })}
                    disabled={controlsDisabled}
                    {...(describedBy === undefined ? {} : { describedBy })}
                    onEnter={save}
                  />
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={controlsDisabled}
                  aria-label={say(AI_CANCEL_LABEL)}
                  onClick={() => revert()}
                >
                  {say("common.cancel")}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={controlsDisabled}
                  aria-label={say(AI_SAVE_LABEL)}
                  onClick={save}
                >
                  {say("common.save")}
                </Button>
              </div>
              <span className={SETUP_HINT_CLASS}>{say(API_KEY_PANEL_HINT)}</span>
              <details className="mt-2">
                <summary className="cursor-pointer py-1.5 text-xs text-ink-2">
                  {say("setup.ai.advanced")}
                </summary>
                <div className="grid gap-[11px] pt-1.5">
                  <SetupModelFields
                    placement={placement}
                    draft={draft}
                    active={configuration.active}
                    actions={actions}
                    disabled={controlsDisabled}
                    describedBy={describedBy}
                    onSwitch={(model) => {
                      actions?.selectModel(model);
                      save();
                    }}
                  />
                  {draft.provider.defaultBaseUrl === undefined ? null : (
                    <>
                      <div>
                        <label
                          className={SETUP_LABEL_CLASS}
                          htmlFor={placementId("onboarding-endpoint-mode", placement)}
                        >
                          {say("setup.ai.endpoint.title")}
                        </label>
                        <Select
                          disabled={controlsDisabled}
                          items={ENDPOINT_MODE_COPY.map(([value, label]) => ({
                            value,
                            label: say(label),
                          }))}
                          value={draft.endpointMode}
                          onValueChange={(value) => {
                            if (value !== null) actions?.setEndpointMode(value);
                          }}
                        >
                          <SelectTrigger
                            id={placementId("onboarding-endpoint-mode", placement)}
                            className={SETUP_SELECT_CLASS}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent align="start">
                            {ENDPOINT_MODE_COPY.map(([value, entry]) => (
                              <SelectItem key={value} value={value}>
                                {say(entry)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      {draft.endpointMode === "custom" ? (
                        <div>
                          <label
                            className={SETUP_LABEL_CLASS}
                            htmlFor={placementId("onboarding-custom-endpoint", placement)}
                          >
                            {say("setup.ai.endpoint.customTitle")}
                          </label>
                          <input
                            id={placementId("onboarding-custom-endpoint", placement)}
                            className={SETUP_FIELD_CLASS}
                            type="url"
                            autoComplete="off"
                            maxLength={4096}
                            disabled={controlsDisabled}
                            value={draft.customEndpoint}
                            aria-describedby={describedBy}
                            onChange={(event) => {
                              actions?.setCustomEndpoint(event.target.value);
                            }}
                          />
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
              </details>
            </>
          )}
          <SetupError surface={surface} section="provider" placement={placement} />
        </SetupSubPanel>
      ) : null}
      {panel === null && ownsError ? (
        <SetupSubPanel name="ai-error" placement={placement}>
          <SetupError surface={surface} section="provider" placement={placement} />
        </SetupSubPanel>
      ) : null}
    </>
  );
}

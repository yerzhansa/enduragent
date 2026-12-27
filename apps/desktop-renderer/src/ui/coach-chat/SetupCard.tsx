import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { ExternalLink, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";
import type { CoachSignInProvider } from "../../onboarding/coach-setup";
import { DESKTOP_CREDENTIAL_SLOTS } from "../../onboarding/constants";
import type { OnboardingActions, OnboardingSurfaceState } from "../../onboarding/controller";
import {
  apiKeyProviders,
  errorSection,
  offeredLanes,
  type SetupLane,
} from "../../onboarding/lanes";
import { chatGptReady, chatGptUiPhase } from "../../onboarding/machine";
import type { LlmSelectionDraft } from "../../onboarding/selection";
import { setupOperationRunning } from "../../onboarding/setup-operation";
import { freeCoachView } from "../../free-coach/view";
import { freeCoachOffered } from "../../state/free-coach-slice";
import {
  coachSetup,
  coachSignIn,
  onboardingCredentialMutationsBlocked,
  setupSignInBlocked,
} from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { recordUsage } from "../../usage-events/record";
import { ApiKeyPanel } from "../onboarding/ApiKeyPanel";
import {
  CoachAiPicker,
  claudeCliFound,
  coachAiOptions,
  type CoachAiOption,
} from "../onboarding/CoachAiPicker";
import { CoachSetupCard } from "../onboarding/CoachSetupCard";
import { RidesChip } from "../onboarding/CoachSetupTimeline";
import {
  CHATGPT_ACTIVATION_FAILURE_COPY,
  CHATGPT_REFUSAL_COPY,
  CHATGPT_RETRY_ACTIVATION_LABEL,
  COACH_AI_PICKER_COPY,
  OPENROUTER_COPY,
  SIGN_IN_PROVIDER_NAMES,
} from "../onboarding/copy";
import {
  OpenRouterPanel,
  openRouterPanelState,
  type OpenRouterPanelState,
} from "../onboarding/OpenRouterPanel";
import { SetupError, setupErrorId } from "../onboarding/SetupRow";
import { FreeCoachChoice, OwnAiHeading } from "../free-coach/FreeCoachChoice";
import { GoogleWaitStatus } from "../free-coach/GoogleWaitStatus";
import {
  dismissFreeCoachSignInResult,
  freeCoachSignInResult,
  SignInStatus,
} from "../free-coach/SignInStatus";
import { useOwnAiPicker, type OwnAiPicker } from "../free-coach/own-ai-picker";
import { CardShell } from "./cards/CardShell";
import { FreeModel } from "./FreeModelCard";
import { messageBox } from "./message-box";
import { followFocus, landFocus, moveFocus } from "../focus-landing";

type ReplyView =
  | {
      readonly kind: "signing-in";
      readonly provider: CoachSignInProvider;
      readonly phase: "waiting-for-browser" | "completing-sign-in";
    }
  | { readonly kind: "openrouter-code"; readonly state: OpenRouterPanelState }
  | { readonly kind: "openrouter-failed"; readonly state: OpenRouterPanelState }
  | { readonly kind: "chatgpt-failed"; readonly status: Message; readonly retryActivation: boolean }
  | { readonly kind: "free-coach-signing-in" }
  | { readonly kind: "choices" };

const NOT_CONNECTED = { connected: false, picked: true } as const;

function replyView(surface: OnboardingSurfaceState, freeCoachWaiting: boolean): ReplyView {
  const signIn = coachSignIn(surface);
  if (signIn?.phase === "awaiting-code") {
    return {
      kind: "openrouter-code",
      state: openRouterPanelState(surface.openRouter, NOT_CONNECTED),
    };
  }
  if (signIn !== null)
    return { kind: "signing-in", provider: signIn.provider, phase: signIn.phase };
  if (freeCoachWaiting) return { kind: "free-coach-signing-in" };
  if (surface.openRouter.signIn.phase === "failed") {
    return {
      kind: "openrouter-failed",
      state: openRouterPanelState(surface.openRouter, NOT_CONNECTED),
    };
  }
  if (surface.draft?.provider.provider !== "openai-codex") return { kind: "choices" };
  const phase = chatGptUiPhase(surface.wizard);
  if (phase === "activation-failed") {
    return {
      kind: "chatgpt-failed",
      status: CHATGPT_ACTIVATION_FAILURE_COPY,
      retryActivation: true,
    };
  }
  const refusal = surface.wizard.chatGptRefusal;
  return phase === "login-failed" && refusal !== null && refusal !== "cancelled"
    ? { kind: "chatgpt-failed", status: CHATGPT_REFUSAL_COPY[refusal], retryActivation: false }
    : { kind: "choices" };
}

function startSignIn(
  provider: Exclude<CoachSignInProvider, "free-coach">,
  actions: OnboardingActions,
  surface: OnboardingSurfaceState,
): void {
  if (provider === "chatgpt") {
    actions.openRouter.dismiss();
    actions.selectProvider("openai-codex");
    if (!chatGptReady(surface.wizard)) actions.startChatGptLogin();
    return;
  }
  actions.selectProvider("openrouter");
  const reactivates =
    surface.wizard.credentialStatus.openrouter === "configured" &&
    surface.configuration?.active?.provider !== "openrouter";
  if (!reactivates) {
    actions.openRouter.start();
    return;
  }
  actions.openRouter.dismiss();
  actions.saveModelKey();
}

function restoreDraft(actions: OnboardingActions, draft: LlmSelectionDraft): void {
  actions.selectProvider(draft.provider.provider);
  actions.selectModel(draft.modelChoice);
  actions.setCustomModel(draft.customModel);
  actions.setEndpointMode(draft.endpointMode);
  actions.setCustomEndpoint(draft.customEndpoint);
}

function keyTarget(providers: ReturnType<typeof apiKeyProviders>, current: string | null) {
  if (providers.some((entry) => entry.provider === current)) return current;
  const anthropic = providers.find((entry) => entry.provider === "anthropic");
  return (anthropic ?? providers[0])?.provider ?? null;
}

function AiChoice(props: { readonly ownAi: OwnAiPicker }): ReactElement {
  const { say } = usePhrasebook();
  const { ownAi } = props;
  const surface = useEnduragentStore((state) => state.onboarding);
  const freeCoachShown = useEnduragentStore(freeCoachOffered);
  const freeCoach = useEnduragentStore(freeCoachView);
  const freeCoachResult = freeCoachShown ? freeCoachSignInResult(freeCoach) : null;
  const resultInPicker =
    freeCoachResult?.kind === "paused" || freeCoachResult?.kind === "no-credits";
  const resultShown = freeCoachResult !== null && freeCoachResult.kind !== "waiting";
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const blocked = useEnduragentStore(setupSignInBlocked);
  const openRouterOff = useEnduragentStore(
    (state) =>
      state.onboarding.loading ||
      state.onboarding.loadUnavailable ||
      onboardingCredentialMutationsBlocked(state) ||
      setupOperationRunning(state.onboarding, "openrouter-sign-in"),
  );
  const chooserRequested = useEnduragentStore(
    (state) => state.coachAiChooserRequested && coachSetup(state).chooser === "ai-needed-card",
  );
  const consumeChooserRequest = useEnduragentStore((state) => state.consumeCoachAiChooserRequest);
  const [panel, setPanel] = useState<"picker" | "api-key" | null>(null);
  const [laneStarted, setLaneStarted] = useState(false);
  const [savedDraft, setSavedDraft] = useState<LlmSelectionDraft | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const firstChoice = useRef<HTMLButtonElement>(null);
  const view = replyView(surface, freeCoachResult?.kind === "waiting");
  const inFlight =
    view.kind === "signing-in" ||
    view.kind === "openrouter-code" ||
    view.kind === "free-coach-signing-in";
  const pickerForced = (ownAi.open || resultInPicker) && !laneStarted;
  const shownPanel = inFlight ? null : (panel ?? (pickerForced ? "picker" : null));
  const shown = view.kind === "signing-in" ? view.phase : (shownPanel ?? view.kind);
  const lastShown = useRef(shown);
  const pickerShown = shownPanel === "picker";

  useEffect(() => {
    if (pickerShown) actions?.detectClaudeCli();
  }, [actions, pickerShown]);

  useEffect(() => setLaneStarted(false), [ownAi.request, freeCoach.flows.signIn]);

  useEffect(() => {
    if (lastShown.current === shown) return;
    lastShown.current = shown;
    moveFocus(
      container.current?.querySelector<HTMLElement>("button:not(:disabled)") ?? messageBox(),
    );
  }, [shown]);

  useEffect(() => {
    if (!chooserRequested) return;
    consumeChooserRequest();
    container.current?.scrollIntoView({ block: "nearest" });
    followFocus(firstChoice.current);
  }, [chooserRequested, consumeChooserRequest]);

  const restoreOnLeave = useRef<(() => void) | null>(null);
  useEffect(() => {
    restoreOnLeave.current =
      shownPanel === "api-key" && actions !== null && savedDraft !== null
        ? () => restoreDraft(actions, savedDraft)
        : null;
  });
  useEffect(
    () => () => {
      const { onboarding } = useEnduragentStore.getState();
      if (!onboarding.readiness.provider && !onboarding.wizard.busy) restoreOnLeave.current?.();
      moveFocus(messageBox());
    },
    [],
  );

  const laneChosen = (lane: SetupLane): void =>
    recordUsage({ name: "ai_lane_chosen", properties: { lane, from: "setup-card" } });
  const leaveOpenRouter = (): void => actions?.openRouter.dismiss();
  const signIn = (provider: Exclude<CoachSignInProvider, "free-coach">): void => {
    if (actions === null || blocked) return;
    laneChosen(provider === "chatgpt" ? "openai-codex" : provider);
    setPanel(null);
    setLaneStarted(true);
    startSignIn(provider, actions, surface);
  };
  const use = (option: CoachAiOption): void => {
    if (option === "openrouter") signIn("openrouter");
    else if (option === "openai-codex") signIn("chatgpt");
    else if (actions !== null && !blocked) {
      laneChosen(option);
      leaveOpenRouter();
      setPanel(null);
      setLaneStarted(true);
      actions.selectProvider(option);
    }
  };
  const keyProviders = apiKeyProviders(surface.configuration);
  const openApiKey = (provider?: string): void => {
    if (actions === null) return;
    laneChosen("api-key");
    leaveOpenRouter();
    const current = surface.draft?.provider.provider ?? null;
    setSavedDraft(surface.draft === null ? null : { ...surface.draft });
    const target = provider ?? keyTarget(keyProviders, current);
    if (target !== null && target !== current) actions.selectProvider(target);
    setPanel("api-key");
  };
  const closeApiKey = (): void => {
    if (actions !== null && savedDraft !== null) restoreDraft(actions, savedDraft);
    setSavedDraft(null);
    setPanel(null);
  };

  const provider =
    view.kind === "signing-in"
      ? SIGN_IN_PROVIDER_NAMES[view.provider]
      : view.kind === "openrouter-code"
        ? SIGN_IN_PROVIDER_NAMES.openrouter
        : view.kind === "free-coach-signing-in"
          ? SIGN_IN_PROVIDER_NAMES["free-coach"]
          : null;
  const status =
    shownPanel !== null
      ? null
      : view.kind === "signing-in"
        ? {
            text:
              view.phase === "waiting-for-browser"
                ? say("coachChat.setup.waitingForBrowser")
                : say(OPENROUTER_COPY.completing),
            danger: false,
          }
        : view.kind === "chatgpt-failed"
          ? { text: say(view.status), danger: true }
          : null;
  const openRouterPanel =
    (view.kind === "openrouter-code" || view.kind === "openrouter-failed") &&
    shownPanel === null ? (
      <OpenRouterPanel
        surface={surface}
        actions={actions}
        placement="reply"
        state={view.state}
        controlsDisabled={openRouterOff}
        onRevert={leaveOpenRouter}
        onPasteKey={() => openApiKey("openrouter")}
      />
    ) : null;
  const ownChoices = (
    <div className="flex min-w-0 flex-wrap gap-2 pt-1">
      <Button
        ref={freeCoachShown ? undefined : firstChoice}
        size="sm"
        variant={freeCoachShown ? "outline" : "default"}
        data-usage="setup.ai.sign-in-openrouter"
        disabled={blocked}
        onClick={() => signIn("openrouter")}
      >
        {say(COACH_AI_PICKER_COPY.openRouterAction)}
        <ExternalLink aria-hidden="true" />
      </Button>
      <Button
        variant="outline"
        size="sm"
        data-usage="setup.ai.sign-in-chatgpt"
        disabled={blocked}
        onClick={() => signIn("chatgpt")}
      >
        {say(COACH_AI_PICKER_COPY.chatGptAction)}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        data-usage="setup.ai.more-options"
        disabled={blocked}
        onClick={() => {
          leaveOpenRouter();
          actions?.detectClaudeCli();
          setPanel("picker");
        }}
      >
        {say("coachChat.setup.moreOptions")}
      </Button>
    </div>
  );
  const choices = freeCoachShown ? (
    <>
      <SignInStatus
        placement="reply"
        activeProvider={surface.configuration?.active?.provider ?? null}
        returnFocus={() => {
          landFocus(firstChoice.current);
        }}
      />
      <div className="pt-1">
        <FreeCoachChoice lead disabled={blocked} buttonRef={firstChoice} />
      </div>
      <OwnAiHeading />
      {ownChoices}
    </>
  ) : (
    ownChoices
  );
  const closePicker = (): void => {
    if (resultShown) dismissFreeCoachSignInResult();
    ownAi.close();
    setLaneStarted(false);
    setPanel(null);
  };
  const body = (() => {
    if (view.kind === "free-coach-signing-in") {
      return (
        <GoogleWaitStatus
          placement="reply"
          line={msg("coachChat.setup.signingInBody", {
            provider: SIGN_IN_PROVIDER_NAMES["free-coach"],
          })}
        />
      );
    }
    if (view.kind === "signing-in") {
      if (view.phase === "completing-sign-in") return null;
      return (
        <div className="flex min-w-0 flex-wrap items-center gap-2 pt-1">
          <Button
            variant="ghost"
            size="sm"
            data-usage="setup.ai.cancel-sign-in"
            disabled={surface.loading || actions === null}
            onClick={() =>
              view.provider === "openrouter"
                ? actions?.openRouter.cancel()
                : actions?.cancelChatGptLogin()
            }
          >
            {say("coachChat.setup.cancelSignIn")}
          </Button>
          {view.provider === "openrouter" ? (
            <button
              type="button"
              className="cursor-pointer border-0 bg-transparent p-0 text-xs font-medium text-ink-2 underline underline-offset-3 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-64 motion-reduce:transition-none"
              data-usage="setup.ai.reopen-sign-in"
              disabled={actions === null}
              onClick={() => actions?.openRouter.reopen()}
            >
              {say("coachChat.setup.signInAgainPage")}
            </button>
          ) : null}
        </div>
      );
    }
    if (view.kind === "openrouter-code") return openRouterPanel;
    if (shownPanel === "picker") {
      return (
        <CoachAiPicker
          className="mb-0 ml-0"
          options={coachAiOptions({
            offered: offeredLanes(surface.configuration, surface.wizard),
            claudeFound: claudeCliFound(surface.wizard.claudeCliState),
          })}
          apiKeyOffered={keyProviders.length > 0}
          freeCoach={
            !freeCoachShown ? null : resultShown ? (
              <SignInStatus
                placement="picker"
                activeProvider={surface.configuration?.active?.provider ?? null}
              />
            ) : (
              <FreeCoachChoice lead={!ownAi.open} disabled={blocked} />
            )
          }
          freeCoachLeads={!ownAi.open && !resultShown}
          focusFirstLane={ownAi.request}
          disabled={blocked}
          onUse={use}
          onApiKey={() => openApiKey()}
          onCancel={closePicker}
        />
      );
    }
    if (shownPanel === "api-key") {
      return (
        <ApiKeyPanel
          surface={surface}
          actions={actions}
          placement="reply"
          keyProviders={keyProviders}
          keySlot={DESKTOP_CREDENTIAL_SLOTS.find(
            (slot) => slot === surface.draft?.provider.provider,
          )}
          describedBy={
            errorSection(surface.wizard.fixedError, surface.lastCommit) === "provider"
              ? setupErrorId("reply")
              : undefined
          }
          controlsDisabled={blocked}
          onSave={() => {
            if (!blocked) actions?.saveModelKey();
          }}
          onRevert={closeApiKey}
        />
      );
    }
    return (
      <>
        {openRouterPanel}
        {view.kind === "chatgpt-failed" && view.retryActivation ? (
          <div className="flex min-w-0 flex-wrap gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              data-usage="setup.ai.retry-chatgpt-activation"
              disabled={blocked}
              onClick={() => actions?.retryChatGptActivation()}
            >
              {say(CHATGPT_RETRY_ACTIVATION_LABEL)}
            </Button>
          </div>
        ) : null}
        {choices}
      </>
    );
  })();
  return (
    <div ref={container}>
      <CardShell
        card="ai-needed"
        eyebrow={say("coachChat.title")}
        label={
          provider === null
            ? say("coachChat.setup.aiLabel")
            : say("coachChat.setup.signingIn", { provider })
        }
      >
        {view.kind === "free-coach-signing-in" ? null : (
          <>
            <p className="m-0 text-sm">
              {provider === null
                ? say("coachChat.setup.aiBody")
                : say("coachChat.setup.signingInBody", { provider })}
            </p>
            <p
              role="status"
              aria-live="polite"
              data-sign-in-phase={view.kind === "signing-in" ? view.phase : undefined}
              className={
                status === null
                  ? "sr-only"
                  : `m-0 flex items-center gap-2 text-sm ${status.danger ? "text-danger" : "text-ink-2"}`
              }
            >
              {view.kind === "signing-in" ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                />
              ) : null}
              {status?.text}
            </p>
          </>
        )}
        {body}
        {inFlight || openRouterPanel !== null || shownPanel === "api-key" ? null : (
          <SetupError surface={surface} section="provider" placement="reply" />
        )}
      </CardShell>
    </div>
  );
}

export function SetupCard(): ReactElement {
  const view = useEnduragentStore(coachSetup);
  const ownAi = useOwnAiPicker();
  return (
    <>
      {view.setupCard !== null ? (
        <CoachSetupCard view={view.setupCard} />
      ) : view.ridesChip ? (
        <RidesChip />
      ) : null}
      {view.aiNeededCard === null && !ownAi.open ? null : <AiChoice ownAi={ownAi} />}
      {view.freeOffer === null ? null : <FreeModel reason={view.freeOffer} />}
    </>
  );
}

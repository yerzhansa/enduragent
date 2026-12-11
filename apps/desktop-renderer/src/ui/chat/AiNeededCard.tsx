import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, ChatTurn } from "@enduragent/ui";
import { ExternalLink, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { DESKTOP_CREDENTIAL_SLOTS } from "../../onboarding/constants";
import type { OnboardingActions, OnboardingSurfaceState } from "../../onboarding/controller";
import { apiKeyProviders, errorSection, offeredLanes } from "../../onboarding/lanes";
import { chatGptReady, chatGptUiPhase } from "../../onboarding/machine";
import type { CoachSetupView, CoachSignInProvider } from "../../onboarding/coach-setup";
import { setupOperationRunning } from "../../onboarding/setup-operation";
import type { LlmSelectionDraft } from "../../onboarding/selection";
import {
  canType,
  coachSetup,
  coachSignIn,
  onboardingCredentialMutationsBlocked,
  setupSignInBlocked,
} from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { ApiKeyPanel } from "../onboarding/ApiKeyPanel";
import {
  CoachAiPicker,
  claudeCliFound,
  coachAiOptions,
  type CoachAiOption,
} from "../onboarding/CoachAiPicker";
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
import { AthleteMessage, CaptionedAthleteMessage } from "./AthleteMessage";
import { CoachCardFrame } from "./coach-card-shell";
import { chatFeedbackMessage } from "./copy";
import { FreeModelCard } from "./FreeModelCard";

const AI_NEEDED_COPY = {
  eyebrow: msg("chat.view.title"),
  label: msg("chat.aiNeeded.label"),
  body: msg("chat.aiNeeded.body"),
  moreOptions: msg("chat.aiNeeded.moreOptions"),
  signingIn: (provider: string): Message => msg("chat.aiNeeded.signingIn", { provider }),
  signingInBody: (provider: string): Message => msg("chat.aiNeeded.signingInBody", { provider }),
} as const;

const SIGN_IN_PHASE_COPY: Readonly<Record<"waiting-for-browser" | "completing-sign-in", Message>> =
  {
    "waiting-for-browser": OPENROUTER_COPY.waiting,
    "completing-sign-in": OPENROUTER_COPY.completing,
  };

const REOPEN_LINK_CLASS =
  "cursor-pointer border-0 bg-transparent p-0 text-xs leading-4 font-medium text-ink-2 underline underline-offset-[3px] transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-default disabled:opacity-64 motion-reduce:transition-none";

const WAITING_CAPTIONS = {
  "no-ai": "waiting",
  "ai-failed": "held",
  "free-offer": "choice",
} as const satisfies Record<NonNullable<CoachSetupView["waitingMessage"]>, string>;

export function AiNeededReply(): ReactElement | null {
  const waiting = useEnduragentStore((state) => coachSetup(state).waitingMessage);
  const card = useEnduragentStore((state) => coachSetup(state).aiNeededCard !== null);
  if (waiting === null) return null;
  return (
    <div className="grid gap-4">
      <WaitingMessage caption={WAITING_CAPTIONS[waiting]} />
      {card ? <AiNeededCard /> : null}
      {waiting === "free-offer" ? <FreeModelCard /> : null}
    </div>
  );
}

function WaitingMessage(props: {
  readonly caption: "waiting" | "held" | "choice";
}): ReactElement | null {
  const { say, format } = usePhrasebook();
  const head = useEnduragentStore((state) => state.chat.queued[0]);
  const onlyWaiting = useEnduragentStore((state) => state.chat.queued.length === 1);
  const removeError = useEnduragentStore((state) => state.chat.queueMutationError ?? null);
  const workBlocked = useEnduragentStore((state) => state.chat.workBlocked);
  const typingAllowed = useEnduragentStore(canType);
  const actions = useEnduragentStore((state) => state.chatActions);
  if (head === undefined) return null;
  const removeErrorMessage = removeError === null ? null : chatFeedbackMessage(removeError);
  const waiting = (
    <CaptionedAthleteMessage
      caption={props.caption}
      action={
        <Button
          className="text-ink-2 hover:text-ink"
          variant="ghost"
          size="xs"
          aria-label={say("chat.queued.removeLabel", { number: format.number(1) })}
          disabled={!typingAllowed || workBlocked || actions === null}
          onClick={() => actions?.removeQueued(head.id)}
        >
          {say("chat.queued.remove")}
        </Button>
      }
    >
      <ChatTurn
        speaker="athlete"
        label={say("chat.transcript.athleteLabel")}
        data-waiting-message={head.id}
      >
        <AthleteMessage text={head.text} />
      </ChatTurn>
    </CaptionedAthleteMessage>
  );
  if (removeError === null || !onlyWaiting) return waiting;
  return (
    <div className="grid justify-items-end gap-1">
      {waiting}
      <p className="m-0 text-xs leading-4 text-danger" role="alert">
        {removeErrorMessage === null ? removeError : say(removeErrorMessage)}
      </p>
    </div>
  );
}

function apiKeyTarget(
  keyProviders: ReturnType<typeof apiKeyProviders>,
  current: string | null,
): string | null {
  if (keyProviders.some((entry) => entry.provider === current)) return current;
  const anthropic = keyProviders.find((entry) => entry.provider === "anthropic");
  return (anthropic ?? keyProviders[0])?.provider ?? null;
}

function restoreDraft(actions: OnboardingActions, draft: LlmSelectionDraft): void {
  actions.selectProvider(draft.provider.provider);
  actions.selectModel(draft.modelChoice);
  actions.setCustomModel(draft.customModel);
  actions.setEndpointMode(draft.endpointMode);
  actions.setCustomEndpoint(draft.customEndpoint);
}

type ReplyView =
  | {
      readonly kind: "signing-in";
      readonly provider: CoachSignInProvider;
      readonly phase: "waiting-for-browser" | "completing-sign-in";
    }
  | { readonly kind: "openrouter-code"; readonly state: OpenRouterPanelState }
  | { readonly kind: "openrouter-failed"; readonly state: OpenRouterPanelState }
  | {
      readonly kind: "chatgpt-failed";
      readonly status: Message;
      readonly retryActivation: boolean;
    }
  | { readonly kind: "choices" };

const OPENROUTER_NOT_CONNECTED = { connected: false, picked: true } as const;

function replyView(surface: OnboardingSurfaceState): ReplyView {
  const signIn = coachSignIn(surface);
  if (signIn?.phase === "awaiting-code") {
    return {
      kind: "openrouter-code",
      state: openRouterPanelState(surface.openRouter, OPENROUTER_NOT_CONNECTED),
    };
  }
  if (signIn !== null) {
    return { kind: "signing-in", provider: signIn.provider, phase: signIn.phase };
  }
  if (surface.openRouter.signIn.phase === "failed") {
    return {
      kind: "openrouter-failed",
      state: openRouterPanelState(surface.openRouter, OPENROUTER_NOT_CONNECTED),
    };
  }
  if (surface.draft?.provider.provider !== "openai-codex") return { kind: "choices" };
  const wizard = surface.wizard;
  const phase = chatGptUiPhase(wizard);
  if (phase === "activation-failed") {
    return {
      kind: "chatgpt-failed",
      status: CHATGPT_ACTIVATION_FAILURE_COPY,
      retryActivation: true,
    };
  }
  const refusal = wizard.chatGptRefusal;
  return phase === "login-failed" && refusal !== null && refusal !== "cancelled"
    ? { kind: "chatgpt-failed", status: CHATGPT_REFUSAL_COPY[refusal], retryActivation: false }
    : { kind: "choices" };
}

function focusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body;
}

function composer(): HTMLElement | null {
  return document.querySelector<HTMLElement>("#message");
}

function reactivatesOpenRouter(surface: OnboardingSurfaceState): boolean {
  return (
    surface.wizard.credentialStatus.openrouter === "configured" &&
    surface.configuration?.active?.provider !== "openrouter"
  );
}

export function startCoachSignIn(
  provider: CoachSignInProvider,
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
  if (!reactivatesOpenRouter(surface)) {
    actions.openRouter.start();
    return;
  }
  actions.openRouter.dismiss();
  actions.saveModelKey();
}

function replyStatus(view: ReplyView): { readonly copy: Message; readonly danger: boolean } | null {
  if (view.kind === "signing-in") return { copy: SIGN_IN_PHASE_COPY[view.phase], danger: false };
  return view.kind === "chatgpt-failed" ? { copy: view.status, danger: true } : null;
}

function AiNeededCard(): ReactElement {
  const { say } = usePhrasebook();
  const surface = useEnduragentStore((state) => state.onboarding);
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const blocked = useEnduragentStore(setupSignInBlocked);
  const openRouterControlsDisabled = useEnduragentStore(
    (state) =>
      state.onboarding.loading ||
      state.onboarding.loadUnavailable ||
      onboardingCredentialMutationsBlocked(state) ||
      setupOperationRunning(state.onboarding, "openrouter-sign-in"),
  );
  const [panel, setPanel] = useState<"picker" | "api-key" | null>(null);
  const [savedDraft, setSavedDraft] = useState<LlmSelectionDraft | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const firstChoice = useRef<HTMLButtonElement>(null);
  const chooserRequested = useEnduragentStore(
    (state) => state.coachAiChooserRequested && coachSetup(state).chooser === "ai-needed-card",
  );
  const consumeChooserRequest = useEnduragentStore((state) => state.consumeCoachAiChooserRequest);
  const view = replyView(surface);
  const inFlight = view.kind === "signing-in" || view.kind === "openrouter-code";
  const shownPanel = inFlight ? null : panel;
  const shown = view.kind === "signing-in" ? view.phase : (shownPanel ?? view.kind);
  const lastShown = useRef(shown);

  useEffect(() => {
    if (lastShown.current === shown) return;
    lastShown.current = shown;
    if (!focusLost()) return;
    (container.current?.querySelector<HTMLElement>("button:not(:disabled)") ?? composer())?.focus();
  }, [shown]);

  useEffect(() => {
    if (!chooserRequested) return;
    consumeChooserRequest();
    container.current?.scrollIntoView({ block: "nearest" });
    firstChoice.current?.focus();
  }, [chooserRequested]);

  const restoreOnLeave = useRef<(() => void) | null>(null);
  useEffect(() => {
    restoreOnLeave.current =
      shownPanel === "api-key" && actions !== null && savedDraft !== null
        ? () => restoreDraft(actions, savedDraft)
        : null;
  });

  useEffect(
    () => () => {
      const surface = useEnduragentStore.getState().onboarding;
      if (!surface.readiness.provider && !surface.wizard.busy) restoreOnLeave.current?.();
      if (focusLost()) composer()?.focus();
    },
    [],
  );

  const leaveOpenRouter = (): void => {
    actions?.openRouter.dismiss();
  };
  const signInOpenRouter = (): void => {
    if (actions === null || blocked) return;
    setPanel(null);
    startCoachSignIn("openrouter", actions, surface);
  };
  const signInChatGpt = (): void => {
    if (actions === null || blocked) return;
    setPanel(null);
    startCoachSignIn("chatgpt", actions, surface);
  };
  const use = (option: CoachAiOption): void => {
    if (option === "openrouter") signInOpenRouter();
    else if (option === "openai-codex") signInChatGpt();
    else if (actions !== null && !blocked) {
      leaveOpenRouter();
      setPanel(null);
      actions.selectProvider(option);
    }
  };
  const keyProviders = apiKeyProviders(surface.configuration);
  const openApiKey = (provider?: string): void => {
    if (actions === null) return;
    leaveOpenRouter();
    const current = surface.draft?.provider.provider ?? null;
    setSavedDraft(surface.draft === null ? null : { ...surface.draft });
    const target = provider ?? apiKeyTarget(keyProviders, current);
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
        : null;
  const status = shownPanel === null ? replyStatus(view) : null;
  const openRouterPanel =
    (view.kind === "openrouter-code" || view.kind === "openrouter-failed") &&
    shownPanel === null ? (
      <OpenRouterPanel
        surface={surface}
        actions={actions}
        placement="reply"
        state={view.state}
        controlsDisabled={openRouterControlsDisabled}
        onRevert={leaveOpenRouter}
        onPasteKey={() => openApiKey("openrouter")}
      />
    ) : null;
  const choices = (
    <div className="flex min-w-0 flex-wrap gap-2 pt-0.5">
      <Button
        ref={firstChoice}
        type="button"
        variant="default"
        size="sm"
        disabled={blocked}
        onClick={signInOpenRouter}
      >
        {say(COACH_AI_PICKER_COPY.openRouterAction)}
        <ExternalLink aria-hidden="true" />
      </Button>
      <Button type="button" variant="outline" size="sm" disabled={blocked} onClick={signInChatGpt}>
        {say(COACH_AI_PICKER_COPY.chatGptAction)}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={blocked}
        onClick={() => {
          leaveOpenRouter();
          actions?.detectClaudeCli();
          setPanel("picker");
        }}
      >
        {say(AI_NEEDED_COPY.moreOptions)}
      </Button>
    </div>
  );
  return (
    <div ref={container}>
      <CoachCardFrame
        cardType="ai-needed"
        eyebrow={say(AI_NEEDED_COPY.eyebrow)}
        label={
          provider === null ? say(AI_NEEDED_COPY.label) : say(AI_NEEDED_COPY.signingIn(provider))
        }
      >
        <p className="m-0 text-sm leading-5 text-ink">
          {provider === null
            ? say(AI_NEEDED_COPY.body)
            : say(AI_NEEDED_COPY.signingInBody(provider))}
        </p>
        <p
          className={
            status === null
              ? "sr-only"
              : `m-0 flex items-center gap-2 text-sm leading-5 ${status.danger ? "text-danger" : "text-ink-2"}`
          }
          role="status"
          aria-live="polite"
          data-sign-in-phase={view.kind === "signing-in" ? view.phase : undefined}
        >
          {view.kind === "signing-in" ? (
            <LoaderCircle
              className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : null}
          {status === null ? null : <span>{say(status.copy)}</span>}
        </p>
        {view.kind === "signing-in" ? (
          view.phase === "completing-sign-in" ? null : (
            <div className="flex min-w-0 flex-wrap items-center gap-2 pt-0.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={surface.loading || actions === null}
                onClick={() => {
                  if (view.provider === "openrouter") actions?.openRouter.cancel();
                  else actions?.cancelChatGptLogin();
                }}
              >
                {say(OPENROUTER_COPY.cancelSignIn)}
              </Button>
              {view.provider === "openrouter" ? (
                <span className="inline-flex items-center">
                  <button
                    type="button"
                    className={REOPEN_LINK_CLASS}
                    disabled={actions === null}
                    onClick={() => actions?.openRouter.reopen()}
                  >
                    {say(OPENROUTER_COPY.reopen)}
                  </button>
                </span>
              ) : null}
            </div>
          )
        ) : view.kind === "openrouter-code" ? (
          openRouterPanel
        ) : shownPanel === "picker" ? (
          <CoachAiPicker
            className="mb-0 ml-0"
            options={coachAiOptions({
              offered: offeredLanes(surface.configuration, surface.wizard),
              claudeFound: claudeCliFound(surface.wizard.claudeCliState),
            })}
            apiKeyOffered={keyProviders.length > 0}
            disabled={blocked}
            onUse={use}
            onApiKey={() => openApiKey()}
            onCancel={() => setPanel(null)}
          />
        ) : shownPanel === "api-key" ? (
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
        ) : (
          <>
            {openRouterPanel}
            {view.kind === "chatgpt-failed" && view.retryActivation ? (
              <div className="flex min-w-0 flex-wrap gap-2 pt-0.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={blocked}
                  onClick={() => actions?.retryChatGptActivation()}
                >
                  {say(CHATGPT_RETRY_ACTIVATION_LABEL)}
                </Button>
              </div>
            ) : null}
            {choices}
          </>
        )}
        {inFlight || openRouterPanel !== null || shownPanel === "api-key" ? null : (
          <SetupError surface={surface} section="provider" placement="reply" />
        )}
      </CoachCardFrame>
    </div>
  );
}

import { modelHintMessage, modelLabelMessage } from "../onboarding/copy";
import type { Phrasebook } from "@enduragent/i18n/messages";
import { usePhrasebook } from "@enduragent/i18n/react";
import { useEffect, useRef, type ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { CUSTOM_MODEL_SELECTION, ONBOARDING_LLM_PROVIDER_LABELS } from "../../onboarding/constants";
import type {
  ProviderModelFormState,
  ProviderModelSettingsState,
} from "../../settings/provider-model-controller";
import { setupOperationRunning } from "../../onboarding/setup-operation";
import { retiredModel } from "../../onboarding/selection";
import { FREE_COACH_PROVIDER } from "@enduragent/coach-contract";
import { freeCoachView } from "../../free-coach/view";
import { settingsMutationActive } from "../../state/settings-slice";
import { useEnduragentStore } from "../../state/store";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@enduragent/ui";
import { FREE_COACH_COPY } from "../free-coach/copy";
import { useFreeCoachRowShown } from "../free-coach/FreeCoachRow";
import { aiCheckRow } from "../onboarding/ai-check-row";
import { useCoachProviderName } from "../onboarding/CoachSetupTimeline";
import { SELECT_LIST_FIT_CLASS } from "../select-list";
import { COACH_SAVE_ERROR_COPY, COACH_VALIDATION_COPY, providerLabelMessage } from "./copy";
import { settingsStyles as styles } from "./styles";
import { landFocus } from "../focus-landing";

function formState(state: ProviderModelSettingsState): ProviderModelFormState | null {
  if (
    state.status === "ready" ||
    state.status === "saving" ||
    state.status === "saved" ||
    (state.status === "error" && state.kind === "save")
  ) {
    return state;
  }
  return null;
}

function providerLabel(value: string, say: Phrasebook["say"]): string {
  const message = providerLabelMessage(value);
  return message === null ? value : say(message);
}

function modelText(value: string, say: Phrasebook["say"]): string {
  const message = modelLabelMessage(value);
  return message === null ? value : say(message);
}

function modelHint(value: string, say: Phrasebook["say"]): string {
  const message = modelHintMessage(value);
  return message === null ? value : say(message);
}

function modelLabel(form: ProviderModelFormState, say: Phrasebook["say"]): string {
  const draft = form.draft;
  if (draft === null) return "";
  if (draft.modelChoice === CUSTOM_MODEL_SELECTION) {
    return draft.customModel.trim() || say("settings.coach.chooseModel");
  }
  return modelText(
    draft.provider.models.find((model) => model.value === draft.modelChoice)?.label ??
      draft.modelChoice,
    say,
  );
}

function routeLabel(form: ProviderModelFormState, say: Phrasebook["say"]): string | null {
  if (form.draft !== null) {
    return `${providerLabel(ONBOARDING_LLM_PROVIDER_LABELS[form.draft.provider.provider], say)} → ${modelLabel(form, say)}`;
  }
  if (form.active === null) return null;
  return `${providerLabel(ONBOARDING_LLM_PROVIDER_LABELS[form.active.provider], say)} → ${form.active.model}`;
}

function feedbackCopy(state: ProviderModelSettingsState, say: Phrasebook["say"]): string | null {
  if (state.status === "closed" || state.status === "loading") return say("settings.coach.loading");
  if (state.status === "error" && state.kind === "load") {
    return say("settings.coach.unavailable");
  }
  if (state.status === "saving") return say("settings.coach.saving");
  if (state.status === "saved") return say("settings.coach.saved");
  if (state.status === "error" && state.kind === "save")
    return say(COACH_SAVE_ERROR_COPY[state.reason]);
  return null;
}

const MARK_COPY = {
  active: "settings.coach.active",
  attention: "settings.credentials.runtime.failed",
  verifying: "settings.credentials.runtime.verifying",
} as const;

function useAiWarning(provider: string | null): "attention" | "verifying" | null {
  const sending = useEnduragentStore((store) => store.coachChat.state?.sending);
  const check = useEnduragentStore((store) => store.coachChat.state?.aiCheck);
  const credit = useEnduragentStore((store) => store.onboarding.openRouter.credit);
  const name = useCoachProviderName();
  if (provider === "openrouter" && credit === "never-paid") return "attention";
  const row = aiCheckRow(sending, check, provider, name);
  if (row === null) return null;
  return row.status === "attention" ? "attention" : "verifying";
}

export function CoachSection(): ReactElement {
  const { say } = usePhrasebook();
  const state = useEnduragentStore((store) => store.settings.coach);
  const mutating = useEnduragentStore((store) => settingsMutationActive(store.settings));
  const port = useEnduragentStore((store) => store.settingsPorts?.coach ?? null);
  const setupBusy = useEnduragentStore(
    (store) => store.onboarding.loading || setupOperationRunning(store.onboarding, "ride-import"),
  );
  const otherSettingSaving = useEnduragentStore((store) =>
    store.settings.savingOwners.some((owner) => owner !== "provider-model"),
  );
  const freeCoachRoute = useEnduragentStore((store) => {
    const view = freeCoachView(store);
    return view.offered && view.known && view.selected;
  });
  const otherLaneFed = useEnduragentStore((store) => {
    const view = freeCoachView(store);
    return view.offered && view.known && !view.selected;
  });
  const freeCoachRowShown = useFreeCoachRowShown();
  const freeCoachIdle = freeCoachRoute && !freeCoachRowShown;
  const controlsDisabled = setupBusy || otherSettingSaving;
  const customModel = useRef<HTMLInputElement>(null);
  const focusCustomModel = useRef(false);

  const form = formState(state);
  const priorFreeCoach = otherLaneFed && form?.active?.provider === FREE_COACH_PROVIDER;
  const editable = freeCoachRoute || priorFreeCoach ? null : form;
  const draft = editable?.draft ?? null;
  const custom = draft?.modelChoice === CUSTOM_MODEL_SELECTION;
  const retired = draft === null ? null : retiredModel(editable?.active ?? null, draft.provider);
  const modelOptions =
    draft === null
      ? []
      : [
          ...draft.provider.models.map((entry) => ({
            value: entry.value,
            label:
              entry.hint === undefined
                ? modelText(entry.label, say)
                : `${modelText(entry.label, say)} · ${modelHint(entry.hint, say)}`,
          })),
          ...(retired === null
            ? []
            : [
                {
                  value: retired.model,
                  label: say("settings.coach.retiredModel", { model: retired.model }),
                },
              ]),
          { value: CUSTOM_MODEL_SELECTION, label: say("settings.coach.otherModel") },
        ];
  const replacedBy = retired?.replacedBy ?? null;
  const noticeShown = retired !== null && draft?.modelChoice === retired.model;

  useEffect(() => {
    if (!focusCustomModel.current) return;
    focusCustomModel.current = false;
    if (custom) landFocus(customModel.current);
  }, [custom]);

  const loadError = state.status === "error" && state.kind === "load";
  const credentialRequired =
    state.status === "error" && state.kind === "save" && state.reason === "credential-required";
  const feedback = feedbackCopy(state, say);
  const routeSummary = freeCoachRoute
    ? freeCoachIdle
      ? null
      : say(FREE_COACH_COPY.coachRoute)
    : editable === null
      ? null
      : routeLabel(editable, say);
  const route = priorFreeCoach
    ? say("settings.coach.loading")
    : (routeSummary ?? say("settings.coach.notConfigured"));
  const providerChangeRequired = editable?.providerChangeRequired === true;
  const warning = useAiWarning(editable?.active?.provider ?? null);
  const settled = state.status !== "saving" && editable?.dirty !== true;
  const mark =
    routeSummary === null || providerChangeRequired
      ? "failed"
      : settled && warning !== null
        ? warning
        : "active";
  const routeState =
    routeSummary === null
      ? say("settings.coach.inactive")
      : providerChangeRequired
        ? say("settings.coach.changeRequired")
        : state.status === "saving"
          ? say("settings.saving")
          : editable?.dirty === true
            ? say("settings.coach.unsaved")
            : say(MARK_COPY[warning ?? "active"]);
  const validation =
    editable?.validationError == null ? "" : say(COACH_VALIDATION_COPY[editable.validationError]);

  return (
    <>
      <h2 className={styles.heading}>{say("settings.coach.title")}</h2>
      <section className={styles.group} aria-label={say("settings.coach.title")}>
        <div className={styles.row}>
          <div className={styles.label}>
            <div className={styles.rowTitle}>{say("settings.coach.route")}</div>
            <div className={styles.rowDetail}>{route}</div>
          </div>
          {priorFreeCoach ? null : (
            <span className={styles.runtime} data-state={mark}>
              {routeState}
            </span>
          )}
        </div>
        {editable === null ? null : (
          <>
            {providerChangeRequired ? (
              <p className={styles.feedback} role="alert">
                {say("settings.coach.unsupported", {
                  operatingSystem: "Windows",
                  codex: "Codex",
                  claude: "Claude",
                })}
              </p>
            ) : null}
            <div className={styles.row}>
              <div className={styles.label} id="coach-provider-label">
                <span className={styles.rowTitle}>{say("settings.coach.provider")}</span>
                <span className={styles.rowDetail}>
                  {editable.active === null
                    ? say("settings.coach.activeUnavailable")
                    : say("settings.coach.currentRoute", {
                        provider: providerLabel(
                          ONBOARDING_LLM_PROVIDER_LABELS[editable.active.provider],
                          say,
                        ),
                        model: editable.active.model,
                      })}
                </span>
              </div>
              <Select
                items={editable.providers.map((entry) => ({
                  value: entry.provider,
                  label: providerLabel(ONBOARDING_LLM_PROVIDER_LABELS[entry.provider], say),
                }))}
                value={draft?.provider.provider ?? null}
                disabled={controlsDisabled}
                onValueChange={(value) => {
                  if (value !== null) port?.changeProvider(value);
                }}
              >
                <SelectTrigger
                  data-usage="settings.coach.provider"
                  id="coach-provider"
                  className={styles.control}
                  aria-labelledby="coach-provider-label"
                >
                  <SelectValue placeholder={say("settings.coach.chooseProvider")} />
                </SelectTrigger>
                <SelectContent align="end">
                  {editable.providers.map((entry) => (
                    <SelectItem key={entry.provider} value={entry.provider}>
                      {providerLabel(ONBOARDING_LLM_PROVIDER_LABELS[entry.provider], say)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className={styles.row}>
              <div className={styles.label} id="coach-model-label">
                <span className={styles.rowTitle}>{say("settings.coach.model")}</span>
              </div>
              <Select
                items={modelOptions}
                value={draft?.modelChoice ?? null}
                disabled={controlsDisabled || draft === null}
                onValueChange={(value) => {
                  if (value === null) return;
                  focusCustomModel.current = value === CUSTOM_MODEL_SELECTION;
                  port?.changeModel(value);
                }}
              >
                <SelectTrigger
                  data-usage="settings.coach.model"
                  id="coach-model"
                  className={styles.control}
                  aria-labelledby="coach-model-label"
                  aria-describedby={noticeShown ? "coach-model-retired" : undefined}
                >
                  <SelectValue placeholder={say("settings.coach.chooseProviderFirst")} />
                </SelectTrigger>
                <SelectContent align="end" className={SELECT_LIST_FIT_CLASS}>
                  {modelOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {noticeShown ? (
              <div className={`${styles.row} ${styles.rowStacked}`}>
                <p className={styles.help} id="coach-model-retired">
                  {say(
                    replacedBy === null
                      ? "settings.coach.retiredNoticeNoReplacement"
                      : "settings.coach.retiredNotice",
                    { model: retired.model },
                  )}
                </p>
                {replacedBy === null ? null : (
                  <Button
                    data-usage="settings.coach.use-replacement"
                    type="button"
                    variant="outline"
                    size="sm"
                    className="self-start"
                    disabled={controlsDisabled}
                    onClick={() => {
                      port?.changeModel(replacedBy);
                    }}
                  >
                    {say("settings.coach.switchModel", {
                      model: modelText(
                        draft.provider.models.find((entry) => entry.value === replacedBy)?.label ??
                          replacedBy,
                        say,
                      ),
                    })}
                  </Button>
                )}
              </div>
            ) : null}
            {custom && draft !== null ? (
              <div className={`${styles.row} ${styles.rowStacked}`}>
                <label className={styles.rowTitle} htmlFor="coach-custom-model">
                  {say("settings.coach.customModel")}
                </label>
                <input
                  id="coach-custom-model"
                  ref={customModel}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  className={`${styles.control} ${styles.controlWide}`}
                  value={draft.customModel}
                  disabled={controlsDisabled}
                  aria-invalid={editable.validationError === null ? undefined : "true"}
                  aria-describedby="coach-model-validation"
                  onBlur={() => port?.commitCustomModel()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      port?.commitCustomModel();
                    }
                  }}
                  onChange={(event) => {
                    port?.changeCustomModel(event.target.value);
                  }}
                />
                <p className={styles.error} id="coach-model-validation" aria-live="polite">
                  {validation}
                </p>
              </div>
            ) : null}
          </>
        )}
        {feedback === null ? null : (
          <p className={styles.feedback} role="status" aria-live="polite" aria-atomic="true">
            {feedback}
          </p>
        )}
        {state.status === "error" ? (
          <div className={styles.actions}>
            {loadError || !credentialRequired ? (
              <Button
                data-usage="settings.coach.retry"
                type="button"
                variant="outline"
                size="sm"
                disabled={mutating || setupBusy}
                onClick={() => {
                  port?.retry();
                }}
              >
                {say("settings.coach.retry")}
              </Button>
            ) : null}
            {credentialRequired ? (
              <Button
                data-usage="settings.coach.review-setup"
                type="button"
                variant="outline"
                size="sm"
                disabled={mutating}
                onClick={() => {
                  port?.openSetup();
                }}
              >
                {say("settings.coach.reviewSetup")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>
    </>
  );
}

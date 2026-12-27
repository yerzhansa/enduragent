import { msg } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@enduragent/ui";
import type { ReactElement } from "react";
import type { OnboardingLlmProviderConfiguration } from "../../onboarding/bridge";
import {
  ONBOARDING_LLM_PROVIDER_LABELS,
  type DesktopCredentialSlot,
} from "../../onboarding/constants";
import type { OnboardingActions, OnboardingSurfaceState } from "../../onboarding/controller";
import { providerLabelMessage } from "../settings/copy";
import { AI_CANCEL_LABEL, AI_SAVE_LABEL, API_KEY_PANEL_HINT, ERROR_COPY } from "./copy";
import { CredentialField } from "./CredentialField";
import {
  placementId,
  SETUP_FIELD_CLASS,
  SETUP_HINT_CLASS,
  SETUP_LABEL_CLASS,
  SETUP_SELECT_CLASS,
  type SetupPlacement,
} from "./SetupCard";
import { SetupModelFields } from "./SetupModelFields";
import { SetupError, SetupSubPanel } from "./SetupRow";

const ENDPOINT_MODE_COPY = [
  ["automatic", msg("setup.ai.endpoint.automatic")],
  ["default", msg("setup.ai.endpoint.default")],
  ["custom", msg("setup.ai.endpoint.custom")],
] as const;

export function ApiKeyPanel(props: {
  readonly surface: OnboardingSurfaceState;
  readonly actions: OnboardingActions | null;
  readonly placement: SetupPlacement;
  readonly keyProviders: readonly OnboardingLlmProviderConfiguration[];
  readonly keySlot: DesktopCredentialSlot | undefined;
  readonly describedBy: string | undefined;
  readonly controlsDisabled: boolean;
  readonly onSave: () => void;
  readonly onRevert: () => void;
}): ReactElement {
  const { say } = usePhrasebook();
  const { surface, actions, placement, keyProviders, keySlot, describedBy, controlsDisabled } =
    props;
  const { configuration, draft } = surface;
  const providerLabel = (value: string): string => {
    const message = providerLabelMessage(value);
    return message === null ? value : say(message);
  };
  return (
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
              data-usage="setup.api-key.provider"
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
                  provider: providerLabel(ONBOARDING_LLM_PROVIDER_LABELS[draft.provider.provider]),
                })}
                disabled={controlsDisabled}
                {...(describedBy === undefined ? {} : { describedBy })}
                onEnter={props.onSave}
              />
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={controlsDisabled}
              data-usage="setup.api-key.cancel"
              aria-label={say(AI_CANCEL_LABEL)}
              onClick={props.onRevert}
            >
              {say("common.cancel")}
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={controlsDisabled}
              data-usage="setup.api-key.save"
              aria-label={say(AI_SAVE_LABEL)}
              onClick={props.onSave}
            >
              {say("common.save")}
            </Button>
          </div>
          <span className={SETUP_HINT_CLASS}>{say(API_KEY_PANEL_HINT)}</span>
          <details className="mt-2">
            <summary
              data-usage="setup.api-key.advanced"
              className="cursor-pointer py-1.5 text-xs text-ink-2"
            >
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
                  props.onSave();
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
                        data-usage="setup.api-key.endpoint"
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
  );
}

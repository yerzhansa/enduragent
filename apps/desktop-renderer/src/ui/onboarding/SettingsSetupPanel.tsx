import { usePhrasebook } from "@enduragent/i18n/react";
import { useEffect, useRef, type ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { rideFileCountMessage, rideImportStatusMessage } from "../../ride-import";
import { useEnduragentStore } from "../../state/store";
import {
  AdditionalCredentialRows,
  CredentialSettingsFeedback,
  desktopCredentialId,
} from "../settings/CredentialsSection";
import { AiRow } from "./AiRow";
import {
  ERROR_COPY,
  RETRY_SETUP_STATUS_LABEL,
  SETUP_SETTINGS_HEADING,
  SETUP_STATUS_UNAVAILABLE_COPY,
} from "./copy";
import type { OnboardingSurfaceState } from "../../onboarding/controller";
import { idleAiProvider } from "../../onboarding/lanes";
import { chatGptReady } from "../../onboarding/machine";
import { placementId, SetupCard } from "./SetupCard";
import { shownSetupError, useIntervalsRecovery } from "./intervals-recovery";
import { TrainingRow } from "./TrainingRow";
import { settingsStyles } from "../settings/styles";
import { followFocus } from "../focus-landing";

export const SETTINGS_SETUP_TITLE_ID = placementId("setup-panel-title", "settings");

export function SetupImportStatus(props: {
  readonly surface: OnboardingSurfaceState;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const importResult = props.surface.rideImport.result;
  const importMessage = rideImportStatusMessage(props.surface.rideImport, {
    imported: say(
      rideFileCountMessage(
        importResult?.files.imported ?? 0,
        format.number(importResult?.files.imported ?? 0, { useGrouping: false }),
      ),
    ),
    quarantined: say(
      rideFileCountMessage(
        importResult?.files.quarantined ?? 0,
        format.number(importResult?.files.quarantined ?? 0, { useGrouping: false }),
      ),
    ),
  });
  const importCopy = importMessage === null ? "" : say(importMessage);
  return (
    <p
      className="import-status m-0 min-h-4 text-xs text-ink-2"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      hidden={importCopy.length === 0}
      data-state={props.surface.rideImport.status}
    >
      {importCopy}
    </p>
  );
}

export function SetupErrorAnnouncer(props: {
  readonly surface: OnboardingSurfaceState;
}): ReactElement {
  const { say } = usePhrasebook();
  const shownError = shownSetupError(
    props.surface.wizard.fixedError,
    useIntervalsRecovery(props.surface),
  );
  return (
    <p className="onboarding-error-announcer sr-only" role="status" aria-live="polite">
      {shownError === null ? "" : say(ERROR_COPY[shownError])}
    </p>
  );
}

export function SettingsSetupPanel(): ReactElement {
  const { say } = usePhrasebook();
  const surface = useEnduragentStore((state) => state.onboarding);
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const panel = useRef<HTMLElement>(null);
  const focused = useRef(-1);

  useEffect(() => {
    actions?.openRouter.checkCredits();
  }, [actions]);

  useEffect(() => {
    if (focused.current === surface.focusSeq) return;
    focused.current = surface.focusSeq;
    followFocus(
      panel.current?.querySelector<HTMLElement>(`#${SETTINGS_SETUP_TITLE_ID}`) ?? null,
      panel.current,
    );
  }, [surface.focusSeq]);

  const primaryAiProvider = idleAiProvider({
    activeProvider: surface.configuration?.active?.provider,
    activeProviderReady: surface.readiness.provider,
    chatGptReady: chatGptReady(surface.wizard),
  });
  const primaryAiCredential = desktopCredentialId(primaryAiProvider);
  return (
    <section
      ref={panel}
      className="setup-panel mx-auto w-full max-w-[760px]"
      data-setup-host="settings"
      aria-busy={surface.loading ? "true" : undefined}
    >
      <h2 id={SETTINGS_SETUP_TITLE_ID} tabIndex={-1} className={settingsStyles.heading}>
        {say(SETUP_SETTINGS_HEADING)}
      </h2>
      {surface.loadUnavailable ? (
        <div
          className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-2 bg-surface px-3 py-2.5"
          data-setup-load-unavailable
          role="status"
          aria-live="polite"
        >
          <span className="text-sm text-ink-2">{say(SETUP_STATUS_UNAVAILABLE_COPY)}</span>
          <Button
            type="button"
            variant="default"
            size="lg"
            data-usage="setup.status.retry"
            disabled={surface.loading}
            onClick={() => {
              void actions?.refresh();
            }}
          >
            {say(RETRY_SETUP_STATUS_LABEL)}
          </Button>
        </div>
      ) : null}
      <SetupCard>
        <AiRow surface={surface} actions={actions} placement="settings" />
        <TrainingRow surface={surface} actions={actions} placement="settings" />
        <AdditionalCredentialRows
          primaryAiCredential={primaryAiCredential}
          primaryAiProvider={primaryAiProvider}
        />
        <CredentialSettingsFeedback />
      </SetupCard>
      <div className="mt-2">
        <SetupImportStatus surface={surface} />
      </div>
      <SetupErrorAnnouncer surface={surface} />
    </section>
  );
}

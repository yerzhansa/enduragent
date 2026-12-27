import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { useEffect, useRef, type ReactElement } from "react";
import type { CoachSetupCardView } from "../../onboarding/coach-setup";
import { repairRequiredCredential } from "../../settings/credential-controller";
import { useEnduragentStore } from "../../state/store";
import { recordUsage } from "../../usage-events/record";
import { CardShell } from "../coach-chat/cards/CardShell";
import { CredentialSettingsFeedback } from "../settings/CredentialsSection";
import { SETUP_USAGE_COPY, SETUP_USAGE_LINK_CLASS, USAGE_PRIVACY_HREF } from "../usage/copy";
import { AiRow } from "./AiRow";
import {
  COACH_SETUP_COPY,
  FOOTER_NOTE,
  RETRY_SETUP_STATUS_LABEL,
  SETUP_STATUS_UNAVAILABLE_COPY,
} from "./copy";
import { SetupImportStatus, SetupErrorAnnouncer } from "./SettingsSetupPanel";
import { placementId } from "./SetupCard";
import { TrainingRow } from "./TrainingRow";
import { moveFocus } from "../focus-landing";

export const COACH_SETUP_TITLE_ID = placementId("setup-panel-title", "coach");

export function CoachSetupCard(props: { readonly view: CoachSetupCardView }): ReactElement {
  const { say } = usePhrasebook();
  const surface = useEnduragentStore((state) => state.onboarding);
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const openPrivacySettings = useEnduragentStore((state) => state.openPrivacySettings);
  const repairShown = useEnduragentStore(
    (state) => repairRequiredCredential(state.settings.credentials) !== null,
  );
  const container = useRef<HTMLDivElement>(null);
  const interacted = useRef(false);
  const focused = useRef(surface.focusSeq);

  useEffect(() => {
    if (focused.current === surface.focusSeq) return;
    focused.current = surface.focusSeq;
    if (!interacted.current) return;
    moveFocus(document.getElementById(COACH_SETUP_TITLE_ID), { leaving: container.current });
  }, [surface.focusSeq]);

  const unavailable = props.view.status === "unavailable";
  const retryShown = unavailable || surface.loadUnavailable;
  return (
    <div
      ref={container}
      data-setup-host="coach"
      onPointerDownCapture={() => {
        interacted.current = true;
      }}
      onKeyDownCapture={() => {
        interacted.current = true;
      }}
    >
      <CardShell
        card="setup"
        eyebrow={say(COACH_SETUP_COPY.eyebrow)}
        title={say(COACH_SETUP_COPY.title)}
        titleId={COACH_SETUP_TITLE_ID}
        busy={surface.loading}
      >
        {retryShown ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-ctl bg-sunk px-3 py-2.5"
            data-setup-load-unavailable=""
            role="status"
            aria-live="polite"
          >
            <span className="text-sm text-ink-2">{say(SETUP_STATUS_UNAVAILABLE_COPY)}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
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
        {unavailable ? null : (
          <div className="flex min-w-0 flex-col">
            <AiRow surface={surface} actions={actions} placement="coach" />
            {props.view.trainingRow ? (
              <TrainingRow surface={surface} actions={actions} placement="coach" />
            ) : null}
            {repairShown ? <CredentialSettingsFeedback /> : null}
          </div>
        )}
        <div
          className="flex flex-col gap-1 border-t border-line pt-2.5 text-xs leading-4 text-ink-2"
          data-setup-footer=""
        >
          <p className="m-0">{say(FOOTER_NOTE)}</p>
          {props.view.usageLine ? (
            <p className="m-0" data-usage-notice="setup-line">
              {say(SETUP_USAGE_COPY.line)}{" "}
              <a
                className={SETUP_USAGE_LINK_CLASS}
                data-usage="setup.usage.details"
                onClick={() =>
                  recordUsage({
                    name: "external_link_opened",
                    properties: { target: "privacy-page" },
                  })
                }
                href={USAGE_PRIVACY_HREF}
                target="_blank"
                rel="noopener noreferrer"
              >
                {say(SETUP_USAGE_COPY.details)}
              </a>
              {" · "}
              <button
                type="button"
                className={SETUP_USAGE_LINK_CLASS}
                data-usage="setup.usage.open-settings"
                onClick={openPrivacySettings}
              >
                {say(SETUP_USAGE_COPY.turnOffInSettings)}
              </button>
            </p>
          ) : null}
        </div>
        <SetupImportStatus surface={surface} />
        <SetupErrorAnnouncer surface={surface} />
      </CardShell>
    </div>
  );
}

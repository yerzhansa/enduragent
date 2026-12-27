import { usePhrasebook } from "@enduragent/i18n/react";
import { claudeCliBadgeMessage, claudeCliIdentityMessage } from "../onboarding/copy";
import { Fragment, useEffect, useRef, type ReactElement, type RefObject } from "react";
import { Button } from "@enduragent/ui";
import type { DesktopCredentialId } from "../../onboarding/bridge";
import { DESKTOP_CREDENTIAL_SLOTS } from "../../onboarding/constants";
import { onboardingCredentialMutationActive } from "../../onboarding/controller";
import { PLATFORM_COPY } from "../../platform-copy";
import type {
  CredentialSettingsEntry,
  CredentialSettingsState,
} from "../../settings/credential-controller";
import {
  belongsInPrimaryAiRow,
  credentialChangesBlocked,
  pendingCredentialRepair,
  repairRequiredCredential,
} from "../../settings/credential-controller";
import { repairRetrying } from "../../settings/credential-repair";
import { settingsMutationActive } from "../../state/settings-slice";
import { useEnduragentStore } from "../../state/store";
import { SetupRow } from "../onboarding/SetupRow";
import { InlineConfirmation } from "@enduragent/ui";
import {
  INTERVALS_DISCONNECT_COPY,
  deleteDetailMessage,
} from "../../settings/credential-delete-copy";
import { credentialRuntimeLabel, credentialFeedbackMessages, credentialKindMessage } from "./copy";
import { followFocus, landFocus } from "../focus-landing";

export const SETUP_CREDENTIAL_EDIT_EVENT = "enduragent:edit-credential";

export interface SetupCredentialEditDetail {
  readonly credential: DesktopCredentialId;
}

function content(state: CredentialSettingsState) {
  if (
    state.status === "ready" ||
    state.status === "confirming" ||
    state.status === "deleting" ||
    state.status === "deleted" ||
    (state.status === "error" && state.kind === "delete")
  ) {
    return state;
  }
  return null;
}

export function desktopCredentialId(
  provider: string | null | undefined,
): DesktopCredentialId | null {
  if (provider === "openai-codex") return provider;
  if (provider === "enduragent-free") return null;
  return DESKTOP_CREDENTIAL_SLOTS.find((credential) => credential === provider) ?? null;
}

function entryFor(
  state: CredentialSettingsState,
  credential: DesktopCredentialId,
): CredentialSettingsEntry | null {
  return content(state)?.entries.find((entry) => entry.credential === credential) ?? null;
}

function openCredentialEditor(credential: DesktopCredentialId): void {
  const selector =
    credential === "intervals-icu"
      ? '[data-setup-trigger="training"]'
      : '[data-setup-trigger="ai"]';
  const trigger = document.querySelector<HTMLButtonElement>(selector);
  landFocus(trigger);
  if (credential === "intervals-icu") {
    trigger?.click();
    return;
  }
  trigger?.dispatchEvent(
    new CustomEvent<SetupCredentialEditDetail>(SETUP_CREDENTIAL_EDIT_EVENT, {
      bubbles: true,
      detail: { credential },
    }),
  );
}

export function CredentialDeleteButton(props: {
  readonly credential: DesktopCredentialId;
  readonly buttonRef?: RefObject<HTMLButtonElement | null>;
  readonly disabled?: boolean;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const state = useEnduragentStore((store) => store.settings.credentials);
  const mutating = useEnduragentStore((store) => settingsMutationActive(store.settings));
  const setupLoading = useEnduragentStore((store) => store.onboarding.loading);
  const onboardingMutating = useEnduragentStore((store) =>
    onboardingCredentialMutationActive(store.onboarding),
  );
  const port = useEnduragentStore((store) => store.settingsPorts?.credentials ?? null);
  const ownButton = useRef<HTMLButtonElement>(null);
  const button = props.buttonRef ?? ownButton;
  const entry = entryFor(state, props.credential);
  const intervalsConnected = useEnduragentStore(
    (store) => store.onboarding.wizard.credentialStatus["intervals-icu"] === "configured",
  );
  const target = "focus" in state ? state.focus : null;
  const changesBlocked = credentialChangesBlocked(state, mutating);
  const intervalsFallback = props.credential === "intervals-icu" && intervalsConnected;

  useEffect(() => {
    if (target?.target === "delete" && target.credential === props.credential) {
      followFocus(button.current);
    }
  }, [props.credential, target]);

  if (entry === null && !intervalsFallback) return null;
  const provider = entry?.provider ?? "Intervals.icu";
  return (
    <Button
      data-usage="settings.credentials.delete"
      type="button"
      ref={button}
      data-setup-delete={props.credential}
      variant="destructive"
      size="sm"
      disabled={
        props.disabled === true ||
        port === null ||
        state.status === "loading" ||
        setupLoading ||
        onboardingMutating ||
        changesBlocked
      }
      aria-label={
        props.credential === "intervals-icu"
          ? say("settings.credentials.disconnect.aria", { intervals: "Intervals.icu" })
          : say("settings.credentials.delete.aria", { provider })
      }
      onClick={() => port?.requestDelete(props.credential)}
    >
      {props.credential === "intervals-icu"
        ? say("settings.credentials.disconnect.action")
        : say("settings.credentials.delete.action")}
    </Button>
  );
}

export function CredentialDeleteConfirmation(props: {
  readonly credential: DesktopCredentialId;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const state = useEnduragentStore((store) => store.settings.credentials);
  const mutating = useEnduragentStore((store) => settingsMutationActive(store.settings));
  const onboardingMutating = useEnduragentStore((store) =>
    onboardingCredentialMutationActive(store.onboarding),
  );
  const port = useEnduragentStore((store) => store.settingsPorts?.credentials ?? null);
  const entry = entryFor(state, props.credential);
  const target = "focus" in state ? state.focus : null;
  const confirmation = content(state)?.confirmation ?? null;
  const deleting = state.status === "deleting";

  if (entry === null || confirmation !== props.credential) return null;
  const intervals = entry.credential === "intervals-icu";
  return (
    <InlineConfirmation
      name={`delete-${entry.credential}`}
      title={
        intervals
          ? say("settings.credentials.disconnect.title", { intervals: "Intervals.icu" })
          : say("settings.credentials.delete.title", { provider: entry.provider })
      }
      copy={
        intervals
          ? say("settings.credentials.disconnect.detail", {
              product: "Enduragent",
              intervals: "Intervals.icu",
              computer: PLATFORM_COPY.computer,
            })
          : say(deleteDetailMessage(entry.credential))
      }
      confirmLabel={
        !intervals
          ? say("settings.credentials.delete.credential")
          : deleting
            ? say("settings.credentials.disconnect.busy")
            : say("settings.credentials.disconnect.action")
      }
      {...(intervals
        ? {}
        : {
            confirmAriaLabel: say("settings.credentials.delete.confirmAria", {
              provider: entry.provider,
            }),
          })}
      focusTarget={
        target?.target === "confirmation-cancel"
          ? "cancel"
          : target?.target === "confirmation-delete"
            ? "confirm"
            : null
      }
      cancelDisabled={mutating}
      confirmDisabled={mutating || onboardingMutating}
      confirmBusy={deleting}
      onCancel={() => port?.cancelDelete()}
      onConfirm={() => port?.confirmDelete()}
    />
  );
}

export function AdditionalCredentialRows(props: {
  readonly primaryAiCredential: DesktopCredentialId | null;
  readonly primaryAiProvider: string | null;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const state = useEnduragentStore((store) => store.settings.credentials);
  const mutating = useEnduragentStore((store) => settingsMutationActive(store.settings));
  const setupLoading = useEnduragentStore((store) => store.onboarding.loading);
  const onboardingMutating = useEnduragentStore((store) =>
    onboardingCredentialMutationActive(store.onboarding),
  );
  const entries = (content(state)?.entries ?? []).filter(
    (entry) =>
      entry.credential !== "intervals-icu" &&
      !belongsInPrimaryAiRow(entry, props.primaryAiCredential),
  );
  const changesBlocked = credentialChangesBlocked(state, mutating);
  const providerStatuses = (content(state)?.providerStatuses ?? []).filter(
    (entry) => entry.provider !== "claude-cli" && entry.provider !== props.primaryAiProvider,
  );

  if (entries.length === 0 && providerStatuses.length === 0) return null;
  return (
    <>
      {entries.map((entry) => (
        <Fragment key={entry.credential}>
          <SetupRow
            id={`saved-${entry.credential}`}
            status="none"
            title={entry.provider}
            subtitle={say("settings.credentials.summary", {
              kind: say(credentialKindMessage(entry.kind)),
              state: say(credentialRuntimeLabel(entry.runtimeState)),
            })}
            trailing={
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  data-usage="settings.credentials.change"
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={setupLoading || onboardingMutating || changesBlocked}
                  aria-label={say("settings.credentials.changeAria", { provider: entry.provider })}
                  onClick={() => openCredentialEditor(entry.credential)}
                >
                  {entry.runtimeState === "failed"
                    ? say("settings.credentials.retryEntry")
                    : say("settings.credentials.change")}
                </Button>
                <CredentialDeleteButton credential={entry.credential} />
              </div>
            }
          />
          <CredentialDeleteConfirmation credential={entry.credential} />
        </Fragment>
      ))}
      {providerStatuses.map((entry) => {
        const badge = say(claudeCliBadgeMessage(entry.state));
        const identity = entry.identity === null ? null : claudeCliIdentityMessage(entry.identity);
        return (
          <SetupRow
            key={entry.provider}
            id={`provider-${entry.provider}`}
            dataProvider={entry.provider}
            status="none"
            title={
              entry.provider === "claude-cli"
                ? say("settings.credentials.claudeProvider", { claude: "Claude" })
                : say("settings.credentials.codexProvider", { codex: "Codex" })
            }
            subtitle={
              <>
                {entry.kind} · {badge}
                {entry.identity === null ? null : (
                  <>
                    {" "}
                    ·{" "}
                    <span data-provider-identity="">
                      {identity === null ? entry.identity : say(identity)}
                    </span>
                  </>
                )}
              </>
            }
          />
        );
      })}
    </>
  );
}

export function CredentialSettingsFeedback(): ReactElement | null {
  const { say } = usePhrasebook();
  const state = useEnduragentStore((store) => store.settings.credentials);
  const mutating = useEnduragentStore((store) => settingsMutationActive(store.settings));
  const port = useEnduragentStore((store) => store.settingsPorts?.credentials ?? null);
  const feedback = useRef<HTMLDivElement>(null);
  const target = "focus" in state ? state.focus : null;
  const repairRequired = repairRequiredCredential(state);
  const reconnecting = repairRetrying(pendingCredentialRepair(state));
  const loading =
    state.status === "loading" || (state.status === "closed" && repairRequired === null);
  const loadError = state.status === "error" && state.kind === "load";
  const current = content(state);
  const recovery = current?.recovery;
  const resetConfirmation = current?.confirmation === "all";
  const canRetryRecovery =
    recovery?.state === "locked" ||
    recovery?.state === "missing" ||
    recovery?.state === "unavailable";
  const canReset =
    recovery !== undefined &&
    !reconnecting &&
    (repairRequired !== null || recovery.state !== "ready" || recovery.unverifiedEnvelopes > 0);
  const announcementMessages = credentialFeedbackMessages(
    "announcement" in state ? state.announcement : "",
  );
  const announcement =
    "announcement" in state && state.announcement.length > 0
      ? announcementMessages === null
        ? state.announcement
        : announcementMessages.map((message) => say(message)).join(" ")
      : state.status === "closed" && repairRequired !== null
        ? say("settings.credentials.repairRequired")
        : loading
          ? say("settings.credentials.loading")
          : "";
  const revokeFailed =
    "announcement" in state &&
    state.announcement.startsWith(INTERVALS_DISCONNECT_COPY.revokeFailed);

  useEffect(() => {
    if (target?.target === "feedback") {
      followFocus(feedback.current);
      return;
    }
    if (target?.target !== "setup") return;
    const selector =
      target.credential === "intervals-icu"
        ? '[data-setup-trigger="training"]'
        : '[data-setup-trigger="ai"]';
    const action = document.querySelector<HTMLButtonElement>(selector);
    followFocus(
      action !== null && !action.disabled
        ? action
        : document.querySelector<HTMLElement>("#setup-panel-title-settings"),
    );
  }, [target]);

  if (announcement.length === 0 && !loadError && repairRequired === null && !resetConfirmation) {
    return null;
  }
  return (
    <>
      <div
        ref={feedback}
        tabIndex={-1}
        className="w-full bg-sunk px-[15px] py-3 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
        data-credential-feedback=""
      >
        {announcement.length === 0 ? null : (
          <p
            className={revokeFailed ? "m-0 text-xs text-warn" : "m-0 text-xs text-ink-2"}
            data-tone={revokeFailed ? "warning" : undefined}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {announcement}
          </p>
        )}
        {loadError || repairRequired !== null || canRetryRecovery || canReset ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {(loadError || repairRequired !== null || canRetryRecovery) && !reconnecting ? (
              <Button
                data-usage="settings.credentials.retry"
                type="button"
                variant="outline"
                size="sm"
                disabled={mutating || loading}
                onClick={() => port?.retry()}
              >
                {canRetryRecovery
                  ? say("settings.credentials.retry")
                  : repairRequired === null
                    ? say("settings.credentials.reconnect")
                    : say("settings.credentials.reload")}
              </Button>
            ) : null}
            {canReset ? (
              <Button
                data-usage="settings.credentials.reset"
                type="button"
                variant="destructive"
                size="sm"
                disabled={mutating || loading || resetConfirmation}
                onClick={() => port?.requestReset?.()}
              >
                {say("settings.credentials.reset.confirm")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {resetConfirmation ? (
        <InlineConfirmation
          name="remove-all-credentials"
          title={say("settings.credentials.reset.title")}
          copy={say("settings.credentials.reset.detail", {
            intervals: "Intervals.icu",
            chatgpt: "ChatGPT",
            telegram: "Telegram",
            computer: PLATFORM_COPY.computer,
          })}
          confirmLabel={say("settings.credentials.reset.confirm")}
          focusTarget={
            target?.target === "confirmation-cancel"
              ? "cancel"
              : target?.target === "confirmation-delete"
                ? "confirm"
                : null
          }
          cancelDisabled={mutating}
          confirmDisabled={mutating}
          confirmBusy={state.status === "deleting"}
          onCancel={() => port?.cancelDelete()}
          onConfirm={() => port?.confirmDelete()}
        />
      ) : null}
    </>
  );
}

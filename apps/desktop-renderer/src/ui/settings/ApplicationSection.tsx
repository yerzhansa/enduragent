import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { APP_VERSION } from "../../app-version";
import { updateClickAction } from "../../update/controller";
import { recordRestartPress } from "../../update/restart-press";
import { settingsUpdateCopy, settingsUpdateState } from "../../update/update-copy";
import { settingsMutationActive } from "../../state/settings-slice";
import { useEnduragentStore } from "../../state/store";
import { KeepFocusButton } from "../kit-next/keep-focus";
import { settingsStyles as styles } from "./styles";

export function ApplicationSection(): ReactElement {
  const phrasebook = usePhrasebook();
  const { say } = phrasebook;
  const update = useEnduragentStore((store) => store.settings.update);
  const mutating = useEnduragentStore((store) => settingsMutationActive(store.settings));
  const ports = useEnduragentStore((store) => store.settingsPorts);
  const copy = settingsUpdateCopy(settingsUpdateState(update), phrasebook);
  const updateBusy =
    mutating || update.pendingAction !== "none" || updateClickAction(update.state) === null;
  return (
    <>
      <h2 className={styles.heading}>{say("settings.application.title")}</h2>
      <section className={styles.group} aria-label={say("settings.application.title")}>
        <div
          className={
            copy.progressBar === undefined ? styles.row : `${styles.row} ${styles.rowStacked}`
          }
        >
          <div className={styles.bareRow}>
            <div className={styles.label}>
              <div className={styles.rowTitle}>
                {say("settings.application.version", {
                  version:
                    APP_VERSION === "unknown"
                      ? say("settings.application.versionUnknown")
                      : APP_VERSION,
                })}
              </div>
              <div
                className={
                  copy.numericDetail === true
                    ? `${styles.rowDetail} tabular-nums`
                    : styles.rowDetail
                }
              >
                {copy.detail}
              </div>
              <span className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
                {copy.announcement}
              </span>
            </div>
            {update.state.status === "disabled" || copy.action === null ? null : (
              <KeepFocusButton
                data-usage="settings.application.update"
                type="button"
                variant="outline"
                size="sm"
                title={copy.label}
                aria-label={copy.label}
                disabled={updateBusy}
                onClick={() => {
                  if (ports !== null) recordRestartPress(update.state, "settings");
                  ports?.update.activate();
                }}
              >
                {copy.action}
              </KeepFocusButton>
            )}
          </div>
          {copy.progressBar === undefined ? null : (
            <div
              role="progressbar"
              aria-label={copy.label}
              aria-valuemin={copy.progressBar.kind === "determinate" ? 0 : undefined}
              aria-valuemax={copy.progressBar.kind === "determinate" ? 100 : undefined}
              aria-valuenow={
                copy.progressBar.kind === "determinate" ? copy.progressBar.percent : undefined
              }
              aria-valuetext={copy.detail}
              className={styles.updateProgressTrack}
            >
              <div
                className={
                  copy.progressBar.kind === "determinate"
                    ? styles.updateProgressFill
                    : styles.updateProgressIndeterminate
                }
                style={
                  copy.progressBar.kind === "determinate"
                    ? { width: `${copy.progressBar.percent}%` }
                    : undefined
                }
              />
            </div>
          )}
        </div>
      </section>
    </>
  );
}

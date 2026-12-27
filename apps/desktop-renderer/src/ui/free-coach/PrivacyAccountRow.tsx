import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { Check } from "lucide-react";
import { useEffect, useRef, type ReactElement } from "react";
import { freeCoachView } from "../../free-coach/view";
import { useEnduragentStore } from "../../state/store";
import { settingsStyles as styles } from "../settings/styles";
import { FREE_COACH_COPY } from "./copy";
import { DeleteAccountDialog, useDeleteEntryFocus } from "./DeleteAccountDialog";
import {
  consumeDeleteFocus,
  deleteDialogOpen,
  openDeleteDialog,
  useDeleteDialog,
} from "./delete-dialog-state";
import { followFocus } from "../focus-landing";

export function PrivacyAccountRow(): ReactElement | null {
  const { say } = usePhrasebook();
  const view = useEnduragentStore(freeCoachView);
  const dialog = useDeleteDialog();
  const entry = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLSpanElement>(null);

  const own = dialog.origin === "privacy";
  const feedStillErasing = view.erase !== null;
  const erased =
    own && dialog.step === "erased" && !view.keyStored && (!view.usedBefore || feedStillErasing);
  const offers = view.usedBefore && !view.keyStored;
  const shown =
    view.offered && view.known && (offers || erased || (own && deleteDialogOpen(dialog)));

  const locked =
    view.signIn !== null ||
    view.flows.running !== null ||
    view.erase !== null ||
    deleteDialogOpen(dialog);
  useDeleteEntryFocus("privacy", entry, locked);

  useEffect(() => {
    if (!erased || dialog.focus !== "result") return;
    consumeDeleteFocus();
    followFocus(result.current);
  }, [dialog.focus, erased]);

  if (!shown) return null;
  return (
    <>
      <div className={styles.row} data-free-coach-account="">
        <div className={styles.label}>
          <span className={styles.rowTitle}>{say(FREE_COACH_COPY.accountTitle)}</span>
          {erased ? (
            <span
              ref={result}
              role="status"
              tabIndex={-1}
              className="mt-1 flex items-center gap-1.5 self-start rounded-chip text-xs text-ink-2"
            >
              <Check className="size-3 shrink-0 text-ok" aria-hidden="true" />
              {say(FREE_COACH_COPY.privacyDeleted)}
            </span>
          ) : (
            <span className="mt-px text-xs text-ink-2">{say(FREE_COACH_COPY.privacyAccount)}</span>
          )}
        </div>
        {erased ? null : (
          <Button
            ref={entry}
            type="button"
            variant="destructive"
            data-usage="free-coach.delete-account.open"
            size="sm"
            disabled={locked}
            onClick={() => openDeleteDialog("privacy")}
          >
            {say(FREE_COACH_COPY.deleteAccount)}
          </Button>
        )}
      </div>
      <DeleteAccountDialog origin="privacy" />
    </>
  );
}

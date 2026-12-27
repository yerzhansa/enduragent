import type { FreeCoachView } from "@enduragent/coach-contract";
import type { Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, InfoTooltip } from "@enduragent/ui";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { freeCoachView, googleEntry, type FreeCoachWindowView } from "../../free-coach/view";
import { useEnduragentStore } from "../../state/store";
import { SETUP_ROW_CHECKING_SUBTITLE } from "../onboarding/copy";
import { SetupSubPanel, StatusDisc, type SetupRowStatus } from "../onboarding/SetupRow";
import { BuyCreditsMessage } from "./BuyCreditsMessage";
import { FREE_COACH_COPY, freeCoachCountCopy } from "./copy";
import {
  DeleteAccountDialog,
  focusGoogleWaitCancel,
  useDeleteEntryFocus,
} from "./DeleteAccountDialog";
import {
  deleteDialogOpen,
  openDeleteDialog,
  useDeleteDialog,
  type DeleteDialog,
} from "./delete-dialog-state";
import { GoogleWaitStatus } from "./GoogleWaitStatus";
import { dismissFreeCoachSignInResult } from "./SignInStatus";

type RowBalance = Pick<FreeCoachView, "state" | "credits" | "stale">;

export function freeCoachRowApplies(view: FreeCoachWindowView, dialog: DeleteDialog): boolean {
  if (!view.offered || !view.known || !view.selected) return false;
  if (view.keyStored || view.state === "out-of-credits") return true;
  if (dialog.origin !== "setup") return false;
  return dialog.step === "running" || dialog.step === "failed" || view.erase !== null;
}

export function useFreeCoachRowShown(): boolean {
  const view = useEnduragentStore(freeCoachView);
  const dialog = useDeleteDialog();
  return freeCoachRowApplies(view, dialog);
}

function settledBalance(view: FreeCoachView): RowBalance | null {
  if (view.state === "signing-in" || view.state === "deleting") return null;
  return { state: view.state, credits: view.credits, stale: view.stale };
}

function sameBalance(left: RowBalance | null, right: RowBalance | null): boolean {
  return (
    left?.state === right?.state && left?.credits === right?.credits && left?.stale === right?.stale
  );
}

function useShownBalance(view: FreeCoachView): RowBalance {
  const settled = settledBalance(view);
  const [last, setLast] = useState<RowBalance | null>(settled);
  if (settled !== null && !sameBalance(settled, last)) setLast(settled);
  return settled ?? last ?? { state: "connected", credits: view.credits, stale: view.stale };
}

function rowLine(balance: RowBalance): Message {
  if (balance.state === "other-device") return FREE_COACH_COPY.otherDeviceRow;
  if (balance.state === "paused") return FREE_COACH_COPY.pausedResult;
  if (balance.state === "out-of-credits") {
    const credits = balance.credits ?? 0;
    return credits > 0
      ? freeCoachCountCopy("creditsNotEnough", credits)
      : freeCoachCountCopy("creditsLeft", 0);
  }
  if (balance.credits === null) return SETUP_ROW_CHECKING_SUBTITLE;
  return freeCoachCountCopy(balance.stale ? "creditsNotUpdated" : "creditsLeft", balance.credits);
}

function rowStatus(balance: RowBalance): SetupRowStatus {
  return balance.state === "connected" ? "ready" : "attention";
}

export function FreeCoachRow(props: {
  readonly switchAi: (state: { readonly disabled: boolean }) => ReactNode;
}): ReactElement {
  const { say } = usePhrasebook();
  const view = useEnduragentStore(freeCoachView);
  const actions = useEnduragentStore((state) => state.freeCoachActions);
  const dialog = useDeleteDialog();
  const balance = useShownBalance(view);
  const row = useRef<HTMLDivElement>(null);
  const deleteEntry = useRef<HTMLButtonElement>(null);

  const signingIn = view.signIn !== null || view.flows.running === "sign-in";
  const locked =
    actions === null ||
    view.flows.running !== null ||
    signingIn ||
    view.erase !== null ||
    deleteDialogOpen(dialog);
  useDeleteEntryFocus("setup", deleteEntry, locked);
  useEffect(() => {
    if (signingIn) focusGoogleWaitCancel(row.current?.parentElement ?? null, row.current);
  }, [signingIn]);
  const status = rowStatus(balance);
  const otherDevice = balance.state === "other-device";

  return (
    <>
      <div
        ref={row}
        className="flex w-full flex-wrap items-center gap-x-[11px] gap-y-2 px-[15px] py-3"
        data-setup-row="ai"
        data-provider="enduragent-free"
        data-state={status}
      >
        <StatusDisc status={status} placement="settings" />
        <div className="min-w-0 flex-[1_1_260px]">
          <span className="flex items-center gap-1.5 text-sm font-medium" data-setup-row-title="">
            {say(FREE_COACH_COPY.name)}
            <InfoTooltip label={say(FREE_COACH_COPY.freeCoachRowInfoLabel)}>
              {say(FREE_COACH_COPY.freeCoachRowInfo)}
            </InfoTooltip>
          </span>
          <span className="mt-px block text-xs text-ink-2" data-setup-row-subtitle="">
            {say(rowLine(balance))}
          </span>
        </div>
        <div
          className="ml-[29px] flex flex-[1_1_100%] flex-wrap items-center gap-2"
          data-free-coach-actions=""
        >
          {otherDevice ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-usage="free-coach.sign-in.start"
              disabled={locked || googleEntry(view) === "disabled"}
              onClick={() => actions?.signIn()}
            >
              {say(FREE_COACH_COPY.signInAgain)}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-usage="free-coach.buy-credits.open"
              disabled={locked}
              onClick={() => actions?.buyCredits("settings")}
            >
              {say(FREE_COACH_COPY.buyCredits)}
            </Button>
          )}
          {props.switchAi({ disabled: locked })}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-usage="free-coach.sign-out"
            disabled={locked}
            onClick={() => actions?.signOut()}
          >
            {say(FREE_COACH_COPY.signOut)}
          </Button>
          <Button
            ref={deleteEntry}
            type="button"
            variant="destructive"
            data-usage="free-coach.delete-account.open"
            size="sm"
            disabled={locked}
            onClick={() => {
              dismissFreeCoachSignInResult();
              openDeleteDialog("setup");
            }}
          >
            {say(FREE_COACH_COPY.deleteAccount)}
          </Button>
        </div>
      </div>
      {signingIn ? (
        <SetupSubPanel name="free-coach">
          <GoogleWaitStatus placement="settings" line={FREE_COACH_COPY.googleWaitHint} />
        </SetupSubPanel>
      ) : null}
      <BuyCreditsMessage placement="settings" />
      <DeleteAccountDialog origin="setup" />
    </>
  );
}

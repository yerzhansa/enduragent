import { useEffect, useRef, type ReactElement } from "react";
import type { DesktopCredentialSlot } from "../../onboarding/constants";
import { registerCredentialDraft, releaseCredentialDraft } from "../../state/credential-drafts";
import {
  placementId,
  SETUP_FIELD_CLASS,
  SETUP_LABEL_CLASS,
  type SetupPlacement,
} from "./SetupCard";

export function CredentialField(props: {
  readonly slot: DesktopCredentialSlot;
  readonly placement: SetupPlacement;
  readonly label: string;
  readonly disabled: boolean;
  readonly describedBy?: string;
  readonly onEnter?: () => void;
}): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const slot = props.slot;
  const placement = props.placement;
  const id = placementId(`credential-${slot}`, placement);
  const onEnter = props.onEnter;

  useEffect(() => {
    const element = input.current;
    registerCredentialDraft(slot, placement, element);
    return () => {
      releaseCredentialDraft(slot, placement, element);
    };
  }, [placement, slot]);

  return (
    <div>
      <label className={SETUP_LABEL_CLASS} htmlFor={id}>
        {props.label}
      </label>
      <input
        ref={input}
        id={id}
        className={SETUP_FIELD_CLASS}
        type="password"
        autoComplete="off"
        disabled={props.disabled}
        data-slot={slot}
        aria-describedby={props.describedBy}
        onKeyDown={
          onEnter === undefined
            ? undefined
            : (event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                onEnter();
              }
        }
      />
    </div>
  );
}

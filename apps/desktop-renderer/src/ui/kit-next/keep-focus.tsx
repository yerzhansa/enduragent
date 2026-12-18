import { Button } from "@enduragent/ui";
import { useState, type ComponentProps, type ReactElement } from "react";

type ButtonProps = ComponentProps<typeof Button>;

export function useHeldFocus(off: boolean) {
  const [focused, setFocused] = useState(false);
  return {
    held: off && focused,
    onFocus: () => setFocused(true),
    onBlur: (event: { readonly currentTarget: Element }) => {
      if (document.activeElement !== event.currentTarget) setFocused(false);
    },
  };
}

export function KeepFocusButton(props: ButtonProps): ReactElement {
  const { held, onFocus, onBlur } = useHeldFocus(props.disabled === true);
  return (
    <Button
      {...props}
      focusableWhenDisabled={held}
      onFocus={(event) => {
        onFocus();
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        onBlur(event);
        props.onBlur?.(event);
      }}
    />
  );
}

export function KeepFocusPlainButton(props: ComponentProps<"button">): ReactElement {
  const off = props.disabled === true;
  const { held, onFocus, onBlur } = useHeldFocus(off);
  return (
    <button
      type="button"
      {...props}
      disabled={off && !held}
      aria-disabled={held ? true : undefined}
      onFocus={(event) => {
        onFocus();
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        onBlur(event);
        props.onBlur?.(event);
      }}
      onClick={off ? undefined : props.onClick}
    />
  );
}

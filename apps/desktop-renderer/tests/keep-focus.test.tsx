import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ActionRow } from "../src/ui/kit-next/card-rows";
import { KeepFocusButton, KeepFocusPlainButton } from "../src/ui/kit-next/keep-focus";

afterEach(cleanup);

const kinds = [
  {
    name: "KeepFocusButton",
    view: (off: boolean) => <KeepFocusButton disabled={off}>Export workouts</KeepFocusButton>,
  },
  {
    name: "KeepFocusPlainButton",
    view: (off: boolean) => (
      <KeepFocusPlainButton disabled={off}>Export workouts</KeepFocusPlainButton>
    ),
  },
  {
    name: "ActionRow",
    view: (off: boolean) => (
      <ActionRow
        actions={[{ id: "a", label: "Export workouts", disabled: off, onClick: () => undefined }]}
      />
    ),
  },
] as const;

for (const kind of kinds) {
  describe(`${kind.name} while it is busy`, () => {
    it("keeps focus when the window loses focus to a file dialog or another app", () => {
      const { rerender } = render(kind.view(false));
      const button = screen.getByRole("button", { name: "Export workouts" });
      act(() => button.focus());
      rerender(kind.view(true));
      expect(button).toHaveAttribute("aria-disabled", "true");
      fireEvent.blur(button);
      fireEvent.focusOut(button);
      expect(document.activeElement).toBe(button);
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).not.toHaveAttribute("disabled");
    });

    it("lets go when the athlete moves focus away", () => {
      const { rerender } = render(
        <>
          {kind.view(false)}
          <button type="button">Elsewhere</button>
        </>,
      );
      const button = screen.getByRole("button", { name: "Export workouts" });
      act(() => button.focus());
      rerender(
        <>
          {kind.view(true)}
          <button type="button">Elsewhere</button>
        </>,
      );
      act(() => screen.getByRole("button", { name: "Elsewhere" }).focus());
      expect(button).not.toHaveAttribute("aria-disabled");
      expect(button.matches(":disabled")).toBe(true);
    });
  });
}

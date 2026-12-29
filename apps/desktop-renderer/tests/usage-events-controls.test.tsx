import { InfoTooltip, InlineConfirmation } from "@enduragent/ui";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { followControlUse } from "../src/usage-events/controls";
import type { RendererUsageEvent, UsageEventRecorder } from "../src/usage-events/types";

let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  stop = undefined;
});

function follow(): unknown[] {
  const pressed: unknown[] = [];
  const recorder: UsageEventRecorder = {
    record(event: RendererUsageEvent) {
      if (event.name === "control_used") pressed.push(event.properties.control);
    },
  };
  stop = followControlUse(document, recorder);
  return pressed;
}

describe("control presses", () => {
  it("sends the id of the control that holds the pressed element", async () => {
    const pressed = follow();
    render(
      <button type="button" data-usage="sidebar.view.open">
        <span>Sweet spot 3x20</span>
      </button>,
    );

    await userEvent.click(screen.getByText("Sweet spot 3x20"));

    expect(pressed).toEqual(["sidebar.view.open"]);
  });

  it.each([
    ["an id outside the list", <button data-usage="sweet-spot.3x20">Open</button>],
    ["no id", <button>Open</button>],
    ["a disabled control", <button data-usage="sidebar.view.open" aria-disabled="true" />],
  ])("sends nothing for %s", async (_, control) => {
    const pressed = follow();
    render(control);

    await userEvent.click(screen.getByRole("button"));

    expect(pressed).toEqual([]);
  });

  it("counts an info button from the UI library, which takes no id", async () => {
    const pressed = follow();
    render(<InfoTooltip label="How your note links to usage data">Linked while on.</InfoTooltip>);

    await userEvent.click(
      screen.getByRole("button", { name: "How your note links to usage data" }),
    );

    expect(pressed).toEqual(["shell.info.open"]);
  });

  it("counts both buttons of a confirmation from the UI library, never its name", async () => {
    const pressed = follow();
    render(
      <InlineConfirmation
        name="delete-fixture-key"
        title="Delete the fixture key?"
        copy="The key is removed from this computer."
        confirmLabel="Delete key"
        focusTarget={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Delete key" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(pressed).toEqual(["shell.confirmation.confirm", "shell.confirmation.cancel"]);
  });

  it("prefers a control's own id inside a confirmation", async () => {
    const pressed = follow();
    render(
      <div data-inline-confirmation="fixture">
        <button type="button">Cancel</button>
        <button type="button" data-usage="settings.credentials.delete">
          Delete
        </button>
      </div>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(pressed).toEqual(["settings.credentials.delete"]);
  });
});

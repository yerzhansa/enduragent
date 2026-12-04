import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { InfoTooltip } from "../src/ui/InfoTooltip";

const LABEL = "How replacing a Plan works";
const BODY = "After you approve, the old Plan’s workouts from tomorrow on come off first.";

function popup(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="info-tooltip-content"]');
}

async function opened(): Promise<HTMLElement> {
  await waitFor(() => {
    expect(popup()).not.toBeNull();
  });
  const element = popup();
  if (element === null) throw new TypeError("info tooltip popup missing");
  return element;
}

async function closed(): Promise<void> {
  await waitFor(() => {
    expect(popup()).toBeNull();
  });
}

function renderTip(): HTMLElement {
  render(
    <>
      <InfoTooltip label={LABEL} title="Replacing a Plan">
        {BODY}
      </InfoTooltip>
      <button type="button">Next control</button>
    </>,
  );
  return screen.getByRole("button", { name: LABEL });
}

describe("InfoTooltip", () => {
  it("is a collapsed button named by its label, with its text hidden until asked for", () => {
    const trigger = renderTip();

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAttribute("data-slot", "info-tooltip-trigger");
    expect(screen.queryByText(BODY)).toBeNull();
  });

  it("shows on hover and hides when the pointer leaves", async () => {
    const user = userEvent.setup();
    const trigger = renderTip();

    await user.hover(trigger);
    const content = await opened();
    expect(content).toHaveTextContent("Replacing a Plan");
    expect(content).toHaveTextContent(BODY);

    await user.unhover(trigger);
    await closed();
  });

  it("shows on keyboard focus without moving focus, and hides when focus moves on", async () => {
    const user = userEvent.setup();
    const trigger = renderTip();

    await user.tab();
    expect(trigger).toHaveFocus();
    const content = await opened();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", content.id);
    expect(screen.getByRole("dialog", { name: "Replacing a Plan" })).toHaveAccessibleDescription(
      BODY,
    );

    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(trigger).not.toHaveFocus();
    await closed();
  });

  it("stays open when Enter is pressed on a focused trigger", async () => {
    const user = userEvent.setup();
    const trigger = renderTip();

    await user.tab();
    await opened();
    await user.keyboard("{Enter}");

    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(popup()).not.toBeNull();
  });

  it("opens on click, stays open after the pointer leaves, and closes on a second click", async () => {
    const user = userEvent.setup();
    const trigger = renderTip();

    await user.click(trigger);
    await opened();
    await user.unhover(trigger);
    expect(popup()).not.toBeNull();

    await user.click(trigger);
    await closed();
  });

  it("stays open when a hovered trigger is clicked after the hover delay", async () => {
    const user = userEvent.setup();
    const trigger = renderTip();

    await user.hover(trigger);
    await opened();
    await new Promise((resolve) => setTimeout(resolve, 600));
    await user.click(trigger);
    await user.unhover(trigger);

    expect(popup()).not.toBeNull();
  });

  it("closes on Escape and keeps focus on the trigger", async () => {
    const user = userEvent.setup();
    const trigger = renderTip();

    await user.click(trigger);
    await opened();
    await user.keyboard("{Escape}");

    await closed();
    expect(trigger).toHaveFocus();
  });

  it("closes only itself on Escape inside a sheet that closes on Escape", async () => {
    const user = userEvent.setup();
    const closeSheet = vi.fn();
    render(
      <aside
        onKeyDown={(event) => {
          if (event.key === "Escape") closeSheet();
        }}
      >
        <InfoTooltip label={LABEL}>
          <a href="https://enduragent.icu/help">How to get those rides</a>
        </InfoTooltip>
      </aside>,
    );
    const trigger = screen.getByRole("button", { name: LABEL });

    await user.click(trigger);
    await opened();
    await user.keyboard("{Escape}");
    await closed();
    expect(closeSheet).not.toHaveBeenCalled();

    await user.click(trigger);
    await opened();
    await user.tab();
    await user.keyboard("{Escape}");
    await closed();
    expect(trigger).toHaveFocus();
    expect(closeSheet).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(closeSheet).toHaveBeenCalledOnce();
  });

  it("closes when the athlete clicks elsewhere", async () => {
    const user = userEvent.setup();
    const trigger = renderTip();

    await user.click(trigger);
    await opened();
    await user.click(screen.getByRole("button", { name: "Next control" }));

    await closed();
  });

  it("names the tooltip by its label when it has no title", async () => {
    const user = userEvent.setup();
    render(<InfoTooltip label="What ending a Plan keeps">{BODY}</InfoTooltip>);

    await user.click(screen.getByRole("button", { name: "What ending a Plan keeps" }));

    await opened();
    expect(screen.getByRole("dialog", { name: "What ending a Plan keeps" })).toHaveTextContent(
      BODY,
    );
  });

  it("lets the keyboard reach a link inside the tooltip and returns focus to the trigger on Escape", async () => {
    const user = userEvent.setup();
    render(
      <InfoTooltip label={LABEL}>
        <a href="https://enduragent.icu/help">How to get those rides</a>
      </InfoTooltip>,
    );
    const trigger = screen.getByRole("button", { name: LABEL });

    await user.click(trigger);
    await opened();
    await user.tab();
    expect(screen.getByRole("link", { name: "How to get those rides" })).toHaveFocus();
    expect(popup()).not.toBeNull();

    await user.keyboard("{Escape}");
    await closed();
    expect(trigger).toHaveFocus();
  });

  it("runs a link trigger's own click and does not pin the tooltip open", async () => {
    const user = userEvent.setup();
    const follow = vi.fn();
    render(
      <InfoTooltip
        label="Hidden rides"
        title="60 activities hidden by Strava"
        trigger={
          <a href="#hidden" aria-label="60 hidden by Strava. How to fix this" onClick={follow} />
        }
        triggerContent="How to fix this"
      >
        Strava keeps these rides from AI tools.
      </InfoTooltip>,
    );
    const link = screen.getByRole("link", { name: "60 hidden by Strava. How to fix this" });

    await user.hover(link);
    await opened();
    await user.click(link);

    expect(follow).toHaveBeenCalledOnce();
    await closed();
  });
});

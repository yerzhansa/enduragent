import { renderLocalized as render } from "./language-harness";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { msg } from "@enduragent/i18n";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import type { SetupLane } from "../src/onboarding/lanes";
import { AiLaneMenu } from "../src/ui/onboarding/AiLaneMenu";

const ALL_LANES: readonly SetupLane[] = ["claude-cli", "openai-codex", "openrouter", "api-key"];

function mount(overrides: Partial<Parameters<typeof AiLaneMenu>[0]> = {}) {
  const onChoose = vi.fn<(lane: SetupLane) => void>();
  const onRecheckClaudeCli = vi.fn<() => void>();
  const triggerRef = createRef<HTMLButtonElement>();
  render(
    <AiLaneMenu
      triggerRef={triggerRef}
      disabled={false}
      providerShown
      lane="openrouter"
      lanes={ALL_LANES}
      note={null}
      onChoose={onChoose}
      onRecheckClaudeCli={onRecheckClaudeCli}
      {...overrides}
    />,
  );
  return { onChoose, onRecheckClaudeCli, triggerRef };
}

const menu = (): HTMLElement | null => document.querySelector('[data-setup-menu="ai"]');

async function open(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole("button", { name: /what powers your coach/u }));
  await waitFor(() => expect(menu()).not.toBeNull());
}

describe("the AI lane menu outside AiRow", () => {
  it("names its trigger by whether an AI shows and hands the trigger to the row", () => {
    const shown = mount();
    const change = screen.getByRole("button", { name: "Change what powers your coach" });
    expect(change).toHaveTextContent("Change");
    expect(change).toHaveAttribute("data-setup-trigger", "ai");
    expect(change.className).toContain("border-transparent");
    expect(shown.triggerRef.current).toBe(change);
  });

  it("offers Choose with an outline trigger when no AI shows", () => {
    mount({ providerShown: false, lane: null });
    const choose = screen.getByRole("button", { name: "Choose what powers your coach" });
    expect(choose).toHaveTextContent("Choose");
    expect(choose.className).not.toContain("border-transparent");
  });

  it("lists each offered lane with its hint and checks the current one", async () => {
    const user = userEvent.setup();
    mount();
    await open(user);
    expect(screen.getByText("AI that powers your coach")).toBeInTheDocument();
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.getAttribute("data-lane"))).toEqual(ALL_LANES);
    expect(items.map((item) => item.textContent)).toEqual([
      "Claude CodeChecks your Claude subscription when selected",
      "ChatGPT subscriptionUse the plan you already pay for",
      "OpenRouterSign in · pay per use, many models",
      "API key9 providers · pay per use",
    ]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "true",
      "false",
    ]);
  });

  it("chooses a lane and closes", async () => {
    const user = userEvent.setup();
    const { onChoose } = mount();
    await open(user);
    await user.click(screen.getByRole("menuitemradio", { name: /API key/u }));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith("api-key");
    await waitFor(() => expect(menu()).toBeNull());
  });

  it("shows the Claude Code note with its recheck action", async () => {
    const user = userEvent.setup();
    const { onRecheckClaudeCli } = mount({
      lane: "claude-cli",
      note: msg("setup.ai.claude.checkAgain", { claudeCode: "Claude Code" }),
    });
    await open(user);
    const note = document.querySelector('[data-setup-note="claude-cli"]');
    expect(note).not.toBeNull();
    await user.click(screen.getByRole("menuitem"));
    expect(onRecheckClaudeCli).toHaveBeenCalledOnce();
  });

  it("disables the trigger while setup is blocked", () => {
    mount({ disabled: true });
    expect(screen.getByRole("button", { name: "Change what powers your coach" })).toBeDisabled();
  });
});

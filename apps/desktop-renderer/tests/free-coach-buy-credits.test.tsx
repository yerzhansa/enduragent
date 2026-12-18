import { renderLocalized as render } from "./language-harness";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BuyCreditsPlacement } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FreeCoachBridge } from "../src/free-coach/bridge";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import type { UsageEventsView } from "../src/usage-events/types";
import { BuyCreditsMessage } from "../src/ui/free-coach/BuyCreditsMessage";

const MESSAGE = "Credit packs aren’t ready yet, so connect your own AI to keep coaching.";
const PLACEMENTS: readonly BuyCreditsPlacement[] = [
  "settings",
  "low_credits_notice",
  "exhausted_card",
];
const USAGE_ON: UsageEventsView = { canSend: true, sharing: true, lock: null, checkInOffBy: null };

const bridge = (): FreeCoachBridge => ({
  freeCoachOffered: vi.fn(async () => true),
  freeCoachSignIn: vi.fn(async () => ({ status: "canceled" }) as const),
  freeCoachCancel: vi.fn(async () => true),
  freeCoachSignOut: vi.fn(async () => ({ status: "signed-out" }) as const),
  freeCoachDelete: vi.fn(async () => ({ status: "canceled" }) as const),
  freeCoachReadCatalog: vi.fn(async () => true),
});

let stop: () => void = () => undefined;

function mount(placement: BuyCreditsPlacement, usage: UsageEventsView = USAGE_ON) {
  const record = vi.fn();
  useEnduragentStore.setState({ activeView: "settings", usage: { view: usage, busy: false } });
  stop = startFreeCoach(useEnduragentStore, bridge(), { record });
  const open = vi.spyOn(window, "open").mockImplementation(() => null);
  render(<BuyCreditsMessage placement={placement} />);
  return { record, open };
}

const press = (placement: BuyCreditsPlacement): void =>
  act(() => useEnduragentStore.getState().freeCoachActions?.buyCredits(placement));

afterEach(() => {
  stop();
  vi.restoreAllMocks();
  useEnduragentStore.setState({
    activeView: "chat",
    usage: USAGE_SURFACE_START,
    freeCoachFlows: FREE_COACH_FLOWS_START,
    freeCoachOwnAiRequested: false,
  });
});

describe("the Buy credits message", () => {
  it.each(PLACEMENTS)("shows D-016 with Choose another AI and Dismiss in %s", (placement) => {
    mount(placement);
    expect(screen.queryByText(MESSAGE)).toBeNull();
    press(placement);
    expect(screen.getByRole("status")).toHaveTextContent(MESSAGE);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Choose another AI", "Dismiss"]);
  });

  it("shows only where Buy credits was pressed", () => {
    mount("settings");
    press("low_credits_notice");
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it.each(PLACEMENTS)("closes on Dismiss in %s (B3-05, B4-06, B4-07)", async (placement) => {
    const user = userEvent.setup();
    mount(placement);
    press(placement);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });

  it("closes and asks for Or use your own AI on Choose another AI", async () => {
    const user = userEvent.setup();
    mount("settings");
    press("settings");
    await user.click(screen.getByRole("button", { name: "Choose another AI" }));
    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(true);
  });

  it.each(PLACEMENTS)("opens no link, anchor or page in %s (FR-054)", async (placement) => {
    const user = userEvent.setup();
    const { open } = mount(placement);
    press(placement);
    expect(document.querySelector("a")).toBeNull();
    expect(document.querySelector("[href]")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Choose another AI" }));
    expect(open).not.toHaveBeenCalled();
  });

  it.each(PLACEMENTS)("shows the same message when usage data is off in %s", (placement) => {
    const { record } = mount(placement, { ...USAGE_ON, sharing: false });
    press(placement);
    expect(screen.getByRole("status")).toHaveTextContent(MESSAGE);
    expect(record).not.toHaveBeenCalled();
  });

  it("draws the Settings panel with an outline and a ghost button (B3-05)", () => {
    mount("settings");
    press("settings");
    expect(document.querySelector('[data-setup-panel="buy-credits"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Choose another AI" }).className).toContain(
      "border-input",
    );
    expect(screen.getByRole("button", { name: "Dismiss" }).className).not.toContain("border-input");
  });

  it.each(["low_credits_notice", "exhausted_card"] as const)(
    "draws the Chat notice in %s (B4-06, B4-07)",
    (placement) => {
      mount(placement);
      press(placement);
      const notice = document.querySelector('[data-chat-notice="buy-credits"]');
      expect(notice).not.toBeNull();
      expect(notice?.getAttribute("role")).toBe("status");
    },
  );
});

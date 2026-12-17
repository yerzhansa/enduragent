import { renderLocalized as render } from "./language-harness";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FreeCoachView } from "@enduragent/coach-contract";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { useEnduragentStore } from "../src/state/store";
import { FreeCoachRow, useFreeCoachRowShown } from "../src/ui/free-coach/FreeCoachRow";
import { AiLaneMenu } from "../src/ui/onboarding/AiLaneMenu";
import { CoachSection } from "../src/ui/settings/CoachSection";
import {
  CONNECTED,
  USAGE_ON,
  setFeed,
  startWith,
  stopFreeCoach,
} from "./free-coach-settings-harness";

afterEach(stopFreeCoach);

const ROW_ACTIONS = ["Buy credits", "Switch AI", "Sign out", "Delete Enduragent account"];

function StubSwitch(props: { readonly disabled: boolean }): ReactElement {
  return (
    <button type="button" aria-haspopup="menu" disabled={props.disabled}>
      Switch AI
    </button>
  );
}

function renderRow(): void {
  render(<FreeCoachRow switchAi={({ disabled }) => <StubSwitch disabled={disabled} />} />);
}

function row(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[data-setup-row="ai"]');
  if (found === null) throw new Error("no Free Coach row");
  return found;
}

function subtitle(): string {
  return row().querySelector("[data-setup-row-subtitle]")?.textContent ?? "";
}

function actionNames(): string[] {
  return within(row())
    .getAllByRole("button")
    .filter((button) => button.getAttribute("data-slot") !== "info-tooltip-trigger")
    .map((button) => button.textContent ?? "");
}

describe("the Settings Free Coach row", () => {
  it.each<[string, FreeCoachView, string, string]>([
    ["42 credits", CONNECTED, "42 credits left", "ready"],
    ["the low state", { ...CONNECTED, state: "low", credits: 8 }, "8 credits left", "attention"],
    [
      "0 credits",
      { ...CONNECTED, state: "out-of-credits", credits: 0 },
      "0 credits left",
      "attention",
    ],
    ["1 credit", { ...CONNECTED, state: "low", credits: 1 }, "1 credit left", "attention"],
    ["a stale read", { ...CONNECTED, stale: true }, "42 credits left · not updated", "ready"],
  ])("shows %s in whole credits, never dollars or a percentage", async (_, feed, line, disc) => {
    await startWith(feed);
    renderRow();
    expect(subtitle()).toBe(line);
    expect(row()).toHaveAttribute("data-state", disc);
    expect(row()).toHaveAttribute("data-provider", "enduragent-free");
    expect(row().textContent).not.toMatch(/[$%]/u);
    expect(within(row()).getByText("Free Coach")).toBeVisible();
  });

  it("has Buy credits, Switch AI, Sign out and Delete Enduragent account", async () => {
    await startWith(CONNECTED);
    renderRow();
    expect(actionNames()).toEqual(ROW_ACTIONS);
    for (const name of ROW_ACTIONS) {
      expect(within(row()).getByRole("button", { name })).toBeEnabled();
    }
  });

  it("shows the Buy credits message in place with Choose another AI", async () => {
    const test = await startWith(CONNECTED, { usage: USAGE_ON });
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const user = userEvent.setup();
    renderRow();
    await user.click(screen.getByRole("button", { name: "Buy credits" }));
    const message = document.querySelector('[data-setup-panel="buy-credits"]');
    expect(message).toHaveTextContent(
      "Credit packs aren’t ready yet, so connect your own AI to keep coaching.",
    );
    expect(test.record).toHaveBeenCalledWith({
      name: "buy_credits_clicked",
      properties: { placement: "settings" },
    });
    await user.click(screen.getByRole("button", { name: "Choose another AI" }));
    expect(useEnduragentStore.getState().freeCoachOwnAiRequested).toBe(true);
    expect(document.querySelector('[data-setup-panel="buy-credits"]')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it("gives focus back to Buy credits when Dismiss closes the message (B3-01, B3-05)", async () => {
    await startWith(CONNECTED, { usage: USAGE_ON });
    const user = userEvent.setup();
    renderRow();
    const buy = within(row()).getByRole("button", { name: "Buy credits" });
    await user.click(buy);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(document.querySelector('[data-setup-panel="buy-credits"]')).toBeNull();
    expect(buy).toBeEnabled();
    expect(buy).toHaveFocus();
  });

  it("shows 0 after a sign-in found no credits, with no key stored", async () => {
    await startWith({
      ...FREE_COACH_SIGNED_OUT,
      state: "out-of-credits",
      selected: true,
      usedBefore: true,
    });
    renderRow();
    expect(subtitle()).toBe("0 credits left");
    expect(actionNames()).toEqual(ROW_ACTIONS);
  });

  it.each([1, 2, 5])(
    "says not enough for a reply at %i credits while out of credits (CL-011)",
    async (credits) => {
      await startWith({ ...CONNECTED, state: "out-of-credits", credits, stale: true });
      renderRow();
      expect(subtitle()).toBe(
        `${credits} ${credits === 1 ? "credit" : "credits"} left · not enough for a reply`,
      );
    },
  );

  it("puts Sign in again in place of Buy credits on another device (CL-011)", async () => {
    await startWith({ ...CONNECTED, state: "other-device" });
    renderRow();
    expect(subtitle()).toBe("Signed in on another device");
    expect(row()).toHaveAttribute("data-state", "attention");
    expect(actionNames()).toEqual([
      "Sign in again",
      "Switch AI",
      "Sign out",
      "Delete Enduragent account",
    ]);
  });

  it("locks every row action but the ⓘ while Sign in again waits (B3-09, CL-007)", async () => {
    const test = await startWith({ ...CONNECTED, state: "other-device" });
    const user = userEvent.setup();
    renderRow();
    await user.click(screen.getByRole("button", { name: "Sign in again" }));
    expect(test.bridge.freeCoachSignIn).toHaveBeenCalledOnce();
    setFeed({ ...CONNECTED, state: "signing-in", signIn: { phase: "waiting-for-browser" } });
    const cancel = screen.getByRole("button", { name: "Cancel sign-in" });
    expect(cancel).toHaveFocus();
    expect(cancel).toBeEnabled();

    const wait = document.querySelector('[data-setup-panel="free-coach"]');
    expect(wait).toHaveTextContent("Finish signing in to Free Coach with Google in your browser.");
    expect(within(wait as HTMLElement).getByRole("status")).toHaveTextContent(
      "Waiting for browser…",
    );
    expect(subtitle()).toBe("Signed in on another device");
    for (const name of ["Sign in again", "Switch AI", "Sign out", "Delete Enduragent account"]) {
      expect(within(row()).getByRole("button", { name })).toBeDisabled();
    }
    expect(within(row()).getByRole("button", { name: "About Free Coach" })).toBeEnabled();
    await user.click(within(wait as HTMLElement).getByRole("button", { name: "Cancel sign-in" }));
    expect(test.bridge.freeCoachCancel).toHaveBeenCalledOnce();
  });

  it("disables Sign in again while a delete's Google step runs (CL-016)", async () => {
    const test = await startWith({ ...CONNECTED, state: "other-device" });
    renderRow();
    setFeed({ ...CONNECTED, state: "deleting", erase: { phase: "google-for-erase" } });
    const signInAgain = within(row()).getByRole("button", { name: "Sign in again" });
    expect(signInAgain).toBeDisabled();
    expect(test.bridge.freeCoachSignIn).not.toHaveBeenCalled();
  });

  it("signs out through the bridge", async () => {
    const test = await startWith(CONNECTED);
    const user = userEvent.setup();
    renderRow();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(test.bridge.freeCoachSignOut).toHaveBeenCalledOnce();
    expect(within(row()).getByRole("button", { name: "Delete Enduragent account" })).toBeDisabled();
  });

  it("opens the lane menu from Switch AI", async () => {
    await startWith(CONNECTED);
    const user = userEvent.setup();
    render(
      <FreeCoachRow
        switchAi={({ disabled }) => (
          <AiLaneMenu
            triggerRef={null}
            disabled={disabled}
            providerShown
            lane="free-coach"
            lanes={["openrouter", "openai-codex", "api-key"]}
            note={null}
            onChoose={vi.fn()}
            onRecheckClaudeCli={vi.fn()}
          />
        )}
      />,
    );
    const trigger = row().querySelector<HTMLElement>('[data-setup-trigger="ai"]');
    expect(trigger).not.toBeNull();
    await user.click(trigger as HTMLElement);
    expect(await screen.findByRole("menu")).toBeVisible();
  });
});

describe("when the Free Coach row shows", () => {
  function Probe(): ReactElement {
    return <output>{useFreeCoachRowShown() ? "row" : "ai choice"}</output>;
  }

  it.each<[string, FreeCoachView | null, boolean, string]>([
    ["Free Coach holds a key", CONNECTED, true, "row"],
    ["on another device", { ...CONNECTED, state: "other-device" }, true, "row"],
    [
      "out of credits with no key (D-018)",
      { ...FREE_COACH_SIGNED_OUT, state: "out-of-credits", selected: true, usedBefore: true },
      true,
      "row",
    ],
    [
      "signed out with Free Coach still selected",
      { ...FREE_COACH_SIGNED_OUT, selected: true, usedBefore: true },
      true,
      "ai choice",
    ],
    [
      "a sign-in runs from the AI choice",
      {
        ...FREE_COACH_SIGNED_OUT,
        state: "signing-in",
        selected: true,
        signIn: { phase: "waiting-for-browser" },
      },
      true,
      "ai choice",
    ],
    ["another lane is selected", { ...CONNECTED, selected: false }, true, "ai choice"],
    ["there is no Google client ID", CONNECTED, false, "ai choice"],
    ["the feed has no Free Coach view", null, true, "ai choice"],
  ])("%s", async (_, feed, offered, shown) => {
    await startWith(feed, { offered });
    render(<Probe />);
    expect(screen.getByRole("status")).toHaveTextContent(shown);
  });
});

describe("the Settings Coach section with Free Coach (B3-06)", () => {
  const settings = useEnduragentStore.getState().settings;

  function showCoach(
    provider: "enduragent-free" | "anthropic" = "enduragent-free",
    model = "example/model-a",
  ): void {
    useEnduragentStore.setState({
      settings: {
        ...settings,
        coach: {
          status: "ready",
          catalogRevision: 1,
          providers: [],
          active: { provider, model, kind: "custom" },
          draft: null,
          providerChangeRequired: false,
          dirty: false,
          validationError: null,
        },
      },
    });
  }

  afterEach(() => {
    useEnduragentStore.setState({ settings });
  });

  it("says Free Coach picks the AI and shows no provider or model picker", async () => {
    await startWith(CONNECTED);
    showCoach();
    render(<CoachSection />);
    const section = screen.getByRole("region", { name: "Coach" });
    expect(section).toHaveTextContent("Free Coach picks the AI for you.");
    expect(section).toHaveTextContent("Active");
    expect(section).not.toHaveTextContent("example/model-a");
    expect(within(section).queryByRole("combobox")).toBeNull();
  });

  it("says not configured, as on a new install, when Free Coach stays selected with no key after sign-out", async () => {
    await startWith({ ...FREE_COACH_SIGNED_OUT, selected: true, usedBefore: true });
    showCoach();
    render(<CoachSection />);
    const section = screen.getByRole("region", { name: "Coach" });
    expect(section).not.toHaveTextContent("Free Coach");
    expect(section).toHaveTextContent("Not configured");
    expect(section).toHaveTextContent("Not active");
    expect(section.querySelector('[data-state="failed"]')).not.toBeNull();
    expect(within(section).queryByRole("combobox")).toBeNull();
  });

  it("never shows Free Coach or its model while Settings still reads the lane that came before", async () => {
    await startWith({ ...CONNECTED, selected: false });
    showCoach();
    render(<CoachSection />);
    const section = screen.getByRole("region", { name: "Coach" });
    expect(section).not.toHaveTextContent("Free Coach");
    expect(section).not.toHaveTextContent("example/model-a");
    expect(section).toHaveTextContent("Loading coach settings…");
    expect(within(section).queryByRole("combobox")).toBeNull();
  });

  it.each<[string, FreeCoachView | null, boolean]>([
    ["the feed has no Free Coach view", null, true],
    ["there is no Google client ID", { ...CONNECTED, selected: false }, false],
  ])(
    "shows the form, not a loading line, when Settings reads Free Coach and %s",
    async (_, feed, offered) => {
      await startWith(feed, { offered });
      showCoach();
      render(<CoachSection />);
      const section = screen.getByRole("region", { name: "Coach" });
      expect(section).not.toHaveTextContent("Loading coach settings…");
      expect(within(section).getAllByRole("combobox")).toHaveLength(2);
    },
  );

  it("keeps the provider and model pickers while another lane is selected", async () => {
    await startWith({ ...CONNECTED, selected: false });
    showCoach("anthropic", "example/model-b");
    render(<CoachSection />);
    const section = screen.getByRole("region", { name: "Coach" });
    expect(section).not.toHaveTextContent("Free Coach picks the AI for you.");
    expect(within(section).getAllByRole("combobox")).toHaveLength(2);
  });

  it("keeps today's section with no Google client ID", async () => {
    await startWith(CONNECTED, { offered: false });
    showCoach("anthropic", "example/model-b");
    render(<CoachSection />);
    const section = screen.getByRole("region", { name: "Coach" });
    expect(section).not.toHaveTextContent("Free Coach picks the AI for you.");
    expect(within(section).getAllByRole("combobox")).toHaveLength(2);
  });
});

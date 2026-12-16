import { renderLocalized as render } from "./language-harness";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { msg, type Message } from "@enduragent/i18n";
import type { FreeCoachView } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import type { FreeCoachBridge } from "../src/free-coach/bridge";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { startFreeCoach } from "../src/free-coach/wiring";
import { FREE_COACH_FLOWS_START } from "../src/state/free-coach-slice";
import { useEnduragentStore } from "../src/state/store";
import { FREE_COACH_COPY } from "../src/ui/free-coach/copy";
import { GoogleWaitStatus, type GoogleWaitPlacement } from "../src/ui/free-coach/GoogleWaitStatus";
import { chatState, OPEN_CHAT } from "./coach-chat-harness";

const SIGNING_IN: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "signing-in",
  signIn: { phase: "waiting-for-browser" },
};
const DELETING: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "deleting",
  usedBefore: true,
  erase: { phase: "google-for-erase" },
};

const LINES: readonly (readonly [GoogleWaitPlacement, Message, string, FreeCoachView])[] = [
  [
    "settings",
    FREE_COACH_COPY.googleWaitHint,
    "Finish signing in to Free Coach with Google in your browser.",
    SIGNING_IN,
  ],
  [
    "delete",
    FREE_COACH_COPY.deleteGoogleWait,
    "Finish signing in with Google in your browser to delete the account.",
    DELETING,
  ],
  [
    "reply",
    msg("coachChat.setup.signingInBody", { provider: "Google" }),
    "Finish signing in with Google in your browser to get my reply.",
    SIGNING_IN,
  ],
];

let stop: () => void = () => undefined;

function mount(placement: GoogleWaitPlacement, line: Message, feed: FreeCoachView) {
  const bridge = {
    freeCoachOffered: vi.fn(async () => true),
    freeCoachSignIn: vi.fn(async () => ({ status: "reopened" }) as const),
    freeCoachCancel: vi.fn(async () => true),
    freeCoachSignOut: vi.fn(async () => ({ status: "signed-out" }) as const),
    freeCoachDelete: vi.fn(async () => ({ status: "canceled" }) as const),
    freeCoachReadCatalog: vi.fn(async () => true),
  } satisfies FreeCoachBridge;
  useEnduragentStore.setState({
    coachChat: { ...OPEN_CHAT, state: chatState({ freeCoach: feed }) },
  });
  stop = startFreeCoach(useEnduragentStore, bridge, { record: vi.fn() });
  const view = render(<GoogleWaitStatus placement={placement} line={line} />);
  return { bridge, view };
}

afterEach(() => {
  stop();
  useEnduragentStore.setState({ coachChat: EMPTY_CHAT, freeCoachFlows: FREE_COACH_FLOWS_START });
});

describe("the one Google wait", () => {
  it.each(LINES)("draws the a4 anatomy in %s", (placement, line, text, feed) => {
    const { view } = mount(placement, line, feed);
    expect(view.container).toHaveTextContent(text);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/^Waiting for browser…$/u);
    expect(status.querySelector("svg.animate-spin")).not.toBeNull();
    expect(within(status).queryByText(text)).toBeNull();
    expect(screen.getByRole("button", { name: "Open the sign-in page again" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Cancel sign-in" })).toBeEnabled();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it.each(LINES)(
    "never draws the OpenRouter waiting button or hint in %s",
    (placement, line, _, feed) => {
      const { view } = mount(placement, line, feed);
      for (const button of screen.getAllByRole("button")) expect(button).toBeEnabled();
      expect(view.container).not.toHaveTextContent("carries on by itself");
      expect(view.container.querySelector('[data-setup-panel="openrouter"]')).toBeNull();
    },
  );

  it.each(LINES)("cancels through the bridge in %s", async (placement, line, _, feed) => {
    const user = userEvent.setup();
    const { bridge } = mount(placement, line, feed);
    await user.click(screen.getByRole("button", { name: "Cancel sign-in" }));
    expect(bridge.freeCoachCancel).toHaveBeenCalledOnce();
  });

  it.each(LINES.filter(([placement]) => placement !== "delete"))(
    "reopens the waiting sign-in page through the bridge in %s",
    async (placement, line, _, feed) => {
      const user = userEvent.setup();
      const { bridge } = mount(placement, line, feed);
      await user.click(screen.getByRole("button", { name: "Open the sign-in page again" }));
      expect(bridge.freeCoachSignIn).toHaveBeenCalledOnce();
      expect(useEnduragentStore.getState().freeCoachFlows.running).toBeNull();
    },
  );

  it("draws the line, status and link in the delete confirmation's text column (B5-05)", () => {
    mount("delete", FREE_COACH_COPY.deleteGoogleWait, DELETING);
    const column = document.querySelector('[data-google-wait="delete"] [data-google-wait-text]');
    expect(column).not.toBeNull();
    expect(within(column as HTMLElement).getByRole("status")).toBeInTheDocument();
    expect(
      within(column as HTMLElement).getByRole("button", { name: "Open the sign-in page again" }),
    ).toBeInTheDocument();
    expect(
      within(column as HTMLElement).queryByRole("button", { name: "Cancel sign-in" }),
    ).toBeNull();
  });
});

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  ATHLETE_FEEDBACK_ENDPOINT,
  ATHLETE_FEEDBACK_MAX_TEXT_CHARS,
  submitFeedback,
  type SubmitFeedbackResult,
} from "@enduragent/coach-contract";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import { Sidebar } from "../src/ui/sidebar/Sidebar";
import { renderLocalized as render } from "./language-harness";

const ID = "a1b2c3d4-e5f6-4789-a012-3456789abcde";
const NOTE = "The power chart is hard to read.";
const SENT = "Thanks — we received your note.";
const FAILED = "Couldn't send that note. It's still in the box — try again.";
const TOO_LONG = "Keep your note to 4000 characters or fewer. Nothing was sent.";

interface Wire {
  readonly url: string;
  readonly body: unknown;
}

let wire: Wire[];
let mailboxStatus: number;
const bridge = vi.fn<(input: { readonly text: string }) => Promise<SubmitFeedbackResult>>();

beforeEach(() => {
  wire = [];
  mailboxStatus = 204;
  bridge.mockReset();
  bridge.mockImplementation(({ text }) =>
    submitFeedback({
      channel: "desktop",
      id: ID,
      text,
      request: async (url, init) => {
        wire.push({ url, body: JSON.parse(init.body) });
        return { status: mailboxStatus };
      },
    }),
  );
  vi.stubGlobal("enduragentAuth", { submitAthleteFeedback: bridge });
});

afterEach(() => {
  vi.unstubAllGlobals();
  useEnduragentStore.setState({ usage: USAGE_SURFACE_START });
});

function share(sharing: boolean): void {
  useEnduragentStore.setState({
    usage: {
      ...USAGE_SURFACE_START,
      view: { canSend: true, sharing, lock: null, checkInOffBy: null },
    },
  });
}

function entry(): HTMLElement {
  return screen.getByRole("button", { name: "Feedback" });
}

async function openForm(): Promise<HTMLElement> {
  await userEvent.click(entry());
  return screen.findByRole("dialog", { name: "Send feedback" });
}

function note(form: HTMLElement): HTMLTextAreaElement {
  return within(form).getByRole("textbox", { name: "Your note" });
}

function press(form: HTMLElement, name: string): HTMLElement {
  return within(form).getByRole("button", { name });
}

describe("the Feedback form", () => {
  it("the note goes to the mailbox with the same fields and limit", async () => {
    render(<Sidebar />);
    const form = await openForm();

    fireEvent.change(note(form), {
      target: { value: "x".repeat(ATHLETE_FEEDBACK_MAX_TEXT_CHARS + 1) },
    });
    await userEvent.click(press(form, "Send"));
    expect(await within(form).findByRole("alert")).toHaveTextContent(TOO_LONG);
    expect(wire).toEqual([]);

    const longest = "x".repeat(ATHLETE_FEEDBACK_MAX_TEXT_CHARS);
    fireEvent.change(note(form), { target: { value: `  ${longest}\n` } });
    await userEvent.click(press(form, "Send"));
    expect(await within(form).findByRole("status")).toHaveTextContent(SENT);
    expect(wire).toEqual([
      { url: ATHLETE_FEEDBACK_ENDPOINT, body: { channel: "desktop", id: ID, text: longest } },
    ]);
  });

  it("keeps Send off until there is a note", async () => {
    render(<Sidebar />);
    const form = await openForm();
    expect(press(form, "Send")).toBeDisabled();
    await userEvent.type(note(form), "   ");
    expect(press(form, "Send")).toBeDisabled();
    await userEvent.type(note(form), NOTE);
    expect(press(form, "Send")).toBeEnabled();
  });

  it.each([
    ["the mailbox refuses it", () => void (mailboxStatus = 400)],
    ["the bridge fails", () => void bridge.mockRejectedValue(new Error("bridge closed"))],
  ])("keeps the note when %s, and sends it again", async (_reason, breakMailbox) => {
    breakMailbox();
    render(<Sidebar />);
    const form = await openForm();
    await userEvent.type(note(form), NOTE);
    await userEvent.click(press(form, "Send"));
    expect(await within(form).findByRole("alert")).toHaveTextContent(FAILED);
    expect(note(form)).toHaveValue(NOTE);

    await userEvent.type(note(form), "!");
    expect(within(form).queryByRole("alert")).toBeNull();

    mailboxStatus = 204;
    bridge.mockResolvedValue({ ok: true });
    await userEvent.click(press(form, "Send"));
    expect(await within(form).findByRole("status")).toHaveTextContent(SENT);
    expect(bridge).toHaveBeenLastCalledWith({ text: `${NOTE}!` });
  });

  it("sends once and stays open while the note is on its way", async () => {
    let arrive!: (result: SubmitFeedbackResult) => void;
    bridge.mockImplementation(() => new Promise((done) => (arrive = done)));
    render(<Sidebar />);
    const form = await openForm();
    await userEvent.type(note(form), NOTE);
    await userEvent.click(press(form, "Send"));

    const sending = press(form, "Sending…");
    expect(sending).toHaveAttribute("aria-disabled", "true");
    expect(press(form, "Cancel")).toBeDisabled();
    expect(note(form)).toHaveAttribute("readonly");
    fireEvent.click(sending);
    await userEvent.keyboard("{Escape}");
    expect(form).toBeVisible();
    expect(bridge).toHaveBeenCalledOnce();

    arrive({ ok: true });
    expect(await within(form).findByRole("status")).toHaveTextContent(SENT);
  });

  it("takes the focus to the note, to Close after sending, and back to the button", async () => {
    render(<Sidebar />);
    const form = await openForm();
    await waitFor(() => expect(note(form)).toHaveFocus());
    await userEvent.type(note(form), NOTE);
    await userEvent.click(press(form, "Send"));
    await waitFor(() => expect(press(form, "Close")).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(entry()).toHaveFocus();

    expect(note(await openForm())).toHaveValue("");
  });

  it.each(["Escape", "Cancel", "a page change"])("keeps an unsent note after %s", async (way) => {
    render(<Sidebar />);
    const form = await openForm();
    await userEvent.type(note(form), NOTE);
    if (way === "Cancel") await userEvent.click(press(form, "Cancel"));
    else await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(entry()).toHaveFocus();
    expect(bridge).not.toHaveBeenCalled();
    if (way === "a page change") {
      const calendar = screen.getByRole("button", { name: "Calendar" });
      await userEvent.click(calendar);
      expect(calendar).toHaveAttribute("aria-current", "page");
    }

    expect(note(await openForm())).toHaveValue(NOTE);
  });
});

describe("the Feedback form and usage data", () => {
  it.each([
    ["sharing is on", () => share(true)],
    ["sharing is off", () => share(false)],
    ["the app has not read the switch yet", () => undefined],
  ])("shows no info button about usage data when %s", async (_, arrange) => {
    arrange();
    render(<Sidebar />);
    const form = await openForm();

    expect(within(form).queryByRole("button", { name: /usage data/iu })).toBeNull();
    expect(form).not.toHaveTextContent("usage data");
  });
});

it("shows only the title, the note box and the buttons, and still names the box for screen readers", async () => {
  render(<Sidebar />);
  const form = await openForm();

  expect(form).not.toHaveTextContent("Goes to the Enduragent authors");
  expect(form.querySelector("label")).toBeNull();
  expect(note(form)).toHaveAccessibleName("Your note");
  expect(note(form)).toHaveAttribute("placeholder", "What went wrong, or what would help?");
});

it("the guide describes the Feedback form for desktop", async () => {
  const guide = await readFile(resolve(import.meta.dirname, "../../../guides/privacy.md"), "utf8");
  const section = guide.split("### Feedback\n\n")[1]?.split("\n\n")[0]?.replaceAll("\n", " ");
  expect(section).toContain("choose **Feedback** in the sidebar");
  expect(section).toContain("On Telegram, send `/feedback` with a note");
  expect(section).toContain("the channel (`telegram` or `desktop`)");
});

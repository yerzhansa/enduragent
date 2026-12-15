import type {
  AttachmentAdmissionReadModel,
  ChatAttachmentComposerItem,
  ChatState,
} from "@enduragent/coach-contract";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { Composer } from "../src/ui/coach-chat/Composer";
import { chatState, memoryStorage, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

type Ready = Extract<ChatAttachmentComposerItem, { status: "ready" }>;

const base = { schemaVersion: 1 as const, kind: "activity" as const, extension: "fit" as const };

const RIDE: ChatAttachmentComposerItem = {
  ...base,
  attachmentId: "ride",
  displayName: "saturday-ride.fit",
  byteSize: 48_128,
  status: "ready",
  preview: {
    kind: "activity",
    sourceFormat: "fit",
    sessions: [{ sport: "cycling", startUtc: 0, durationSeconds: 5400, distanceMeters: 42_000 }],
  },
};

const NOTES: ChatAttachmentComposerItem = {
  schemaVersion: 1,
  attachmentId: "notes",
  displayName: "training-notes.pdf",
  kind: "document",
  extension: "pdf",
  byteSize: 3_072,
  status: "ready",
  preview: { kind: "document", extractedTextChars: 400, visualPageCount: 0 },
};

const BROKEN: ChatAttachmentComposerItem = {
  ...base,
  attachmentId: "broken",
  displayName: "broken-ride.fit",
  byteSize: 2_048,
  status: "failed",
  stage: "parsing",
  failureCode: "bad-fit",
  retryable: true,
};

const BLOCK: ChatAttachmentComposerItem = {
  schemaVersion: 1,
  attachmentId: "block",
  displayName: "january-block.zwo",
  kind: "workout",
  extension: "zwo",
  byteSize: 6_144,
  status: "ready",
  preview: {
    kind: "workout",
    selectedWorkoutId: null,
    workouts: [
      { workoutId: "a", title: "Over-unders", durationSeconds: 3900, target: "FTP", purpose: null },
      { workoutId: "b", title: "Easy spin", durationSeconds: 2700, target: "Z2", purpose: null },
    ],
  },
} as ChatAttachmentComposerItem;

function composerWith(...attachments: ChatAttachmentComposerItem[]): Partial<ChatState> {
  return {
    composer: {
      schemaVersion: 1,
      capabilities: { schemaVersion: 1 },
      draft: {
        schemaVersion: 1,
        chatId: "desktop",
        text: "",
        state: "active",
        updatedAt: "2031-05-14T08:00:00.000Z",
        attachments,
      },
    } as unknown as ChatState["composer"],
  };
}

const sixth: AttachmentAdmissionReadModel = {
  selectionId: "six",
  displayName: "race-day.png",
  status: "rejected",
  reason: "message_limit",
};

const send = () => screen.getByRole<HTMLButtonElement>("button", { name: "Send message" });
const row = (name: string) =>
  screen.getByText(name).closest<HTMLElement>("[data-chat-attachment]")!;

describe("files in the text box", () => {
  let chat: ReturnType<typeof startChatOnScreen>;
  afterEach(() => {
    chat.close();
    vi.restoreAllMocks();
  });

  const open = async (values: Partial<ChatState>, picked: AttachmentAdmissionReadModel[] = []) => {
    const pickFiles = vi.fn(async () => picked);
    chat = startChatOnScreen(memoryStorage(), pickFiles);
    await act(() => chat.show(chatState(values)));
    renderLocalized(<Composer onNewest={() => undefined} />);
    return pickFiles;
  };

  it("choose and paste add a file, and each ready file is one row inside the frame", async () => {
    const pickFiles = await open(composerWith(RIDE, NOTES));
    expect(row("saturday-ride.fit").textContent).toContain(
      "FIT · 47 KB · 1h 30m · 42.0 km · Will be imported when sent",
    );
    expect(row("training-notes.pdf").textContent).toContain(
      "PDF · 3 KB · Your coach can read this file.",
    );
    expect(row("saturday-ride.fit").closest(".composer-shell")).not.toBeNull();
    expect(screen.getByRole("region", { name: "saturday-ride.fit attachment" })).toBe(
      row("saturday-ride.fit"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Attach files" }));
    expect(pickFiles).toHaveBeenLastCalledWith("choose");
    const image = new File(["x"], "shot.png", { type: "image/png" });
    fireEvent.paste(screen.getByRole("textbox", { name: "Message your coach" }), {
      clipboardData: { items: [{ type: "image/png", kind: "file", getAsFile: () => image }] },
    });
    expect(pickFiles).toHaveBeenLastCalledWith("paste");
  });

  it("a ride shorter than a minute leaves out its duration, as a missing distance is", async () => {
    const short = {
      ...RIDE,
      preview: {
        kind: "activity",
        sourceFormat: "fit",
        sessions: [{ sport: "cycling", startUtc: 0, durationSeconds: 2, distanceMeters: null }],
      },
    } as ChatAttachmentComposerItem;
    await open(composerWith(short));
    expect(row("saturday-ride.fit").textContent).toContain(
      "FIT · 47 KB · Will be imported when sent",
    );
  });

  it("a sixth file says the limit is 5, and the five can still be sent", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const bottom = this.getAttribute("data-chat-attachment") === null ? 100 : 160;
      return { bottom } as DOMRect;
    });
    await open(composerWith(RIDE, NOTES), [sixth]);
    await userEvent.click(screen.getByRole("button", { name: "Attach files" }));
    const limit = row("Up to 5 files per message");
    expect(limit.textContent).toContain("Send these first, then add race-day.png.");
    expect(limit.parentElement?.scrollTop, "the tray scrolls the limit row into view").toBe(60);
    expect(send().disabled).toBe(false);
    await userEvent.click(within(limit).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Up to 5 files per message")).toBeNull();
  });

  it("a file that cannot be read says why and can be removed or tried again", async () => {
    await open(composerWith(RIDE, BROKEN));
    const broken = row("broken-ride.fit");
    expect(broken.getAttribute("role")).toBe("alert");
    expect(broken.textContent).toContain(
      "Couldn’t read this file: it may be damaged or incomplete.",
    );
    await userEvent.click(within(broken).getByRole("button", { name: "Try again" }));
    await userEvent.click(within(broken).getByRole("button", { name: "Remove broken-ride.fit" }));
    expect(chat.coach.calls).toEqual([
      { method: "retryChatAttachment", params: { chatId: "desktop", attachmentId: "broken" } },
      { method: "removeChatAttachment", params: { chatId: "desktop", attachmentId: "broken" } },
    ]);
  });

  it("a file with several workouts asks for one before Send turns on", async () => {
    await open({ ...composerWith(BLOCK) });
    useEnduragentStore.getState().coachChatActions?.type("Is this one right for Thursday?");
    expect(row("january-block.zwo").textContent).toContain("ZWO · 6 KB · Select a workout");
    expect(send().disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Over-unders · 1h 5m" }));
    expect(chat.coach.calls.at(-1)).toEqual({
      method: "selectChatAttachmentWorkout",
      params: { chatId: "desktop", attachmentId: "block", workoutId: "a" },
    });
    const picked = { ...BLOCK, preview: { ...(BLOCK as Ready).preview, selectedWorkoutId: "a" } };
    await act(() => chat.show(chatState(composerWith(picked as ChatAttachmentComposerItem))));
    expect(row("january-block.zwo").textContent).toContain("Over-unders selected");
    expect(send().disabled).toBe(false);
  });

  it("other reasons each have their own row", async () => {
    const rejected = (displayName: string, reason: string) =>
      ({
        selectionId: displayName,
        displayName,
        status: "rejected",
        reason,
      }) as AttachmentAdmissionReadModel;
    await open(composerWith(RIDE), [
      rejected("empty-ride.fit", "empty_file"),
      rejected("training-book.pdf", "file_too_large"),
      rejected("ride.mov", "format_unsupported"),
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Attach files" }));
    expect(row("empty-ride.fit").textContent).toContain("This file is empty.");
    expect(row("training-book.pdf").textContent).toContain("This file is too big to add.");
    expect(row("ride.mov").textContent).toContain("This file type isn’t supported");
  });
});

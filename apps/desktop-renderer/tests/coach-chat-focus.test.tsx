import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

describe("the text box when Chat opens", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => chat.close());

  // Fails until fix-gaps lands: the new text box does not take the focus on mount.
  it.fails("takes the focus when Chat mounts on screen", async () => {
    await act(() => chat.show(chatState()));
    renderLocalized(<ChatView />);
    expect(screen.getByRole("textbox", { name: "Message your coach" })).toHaveFocus();
  });

  it("stays unfocused when the app opens on another page", async () => {
    useEnduragentStore.setState({ activeView: "calendar" });
    await act(() => chat.show(chatState()));
    renderLocalized(<ChatView />);
    expect(screen.getByRole("textbox", { name: "Message your coach" })).not.toHaveFocus();
  });
});

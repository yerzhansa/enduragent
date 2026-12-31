import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import type { DesktopUpdateState } from "../src/update/controller";
import {
  isOff,
  resetUpdatePage,
  settingsAnnouncement,
  settingsButton,
  settingsText,
  showUpdatePage,
  sidebarAnnouncement,
  sidebarButton,
} from "./update-harness";

type Page = Awaited<ReturnType<typeof showUpdatePage>>;

function holdAnswer(page: Page, method: "downloadUpdate" | "restartToUpdate") {
  let fail!: () => void;
  page.bridge[method].mockImplementation(
    () =>
      new Promise<DesktopUpdateState>((_resolve, reject) => {
        fail = () => reject(new Error("synthetic"));
      }),
  );
  return { fail: () => act(async () => fail()) };
}

async function press(button: HTMLButtonElement | null): Promise<void> {
  if (button === null) throw new TypeError("there is no button to press");
  await userEvent.click(button);
}

const shownButton = (button: HTMLButtonElement | null) =>
  button === null
    ? null
    : { text: button.textContent, name: button.getAttribute("aria-label"), off: isOff(button) };

afterEach(resetUpdatePage);

describe.each([
  ["the sidebar", sidebarButton],
  ["Settings", settingsButton],
] as const)("after a click in %s, before the next state", (_place, find) => {
  it("Download update looks as if the app asks the Store, and a failed call brings the old text back", async () => {
    const page = await showUpdatePage({ status: "available", notice: "download-failed" });
    const answer = holdAnswer(page, "downloadUpdate");
    await press(find());
    const waiting = { text: "Download update", name: "Download update", off: true };
    expect(shownButton(sidebarButton())).toEqual(waiting);
    expect(shownButton(settingsButton())).toEqual(waiting);
    expect(sidebarAnnouncement().textContent).toBe("");
    expect(settingsText().textContent).toBe("An update is available");

    await answer.fail();
    expect(shownButton(sidebarButton())).toEqual({ ...waiting, off: false });
    expect(sidebarAnnouncement().textContent).toBe("Download update");
    expect(settingsText().textContent).toBe("Update download failed. Try again");
    expect(shownButton(settingsButton())).toEqual({
      text: "Try update again",
      name: "Try update again",
      off: false,
    });
  });

  it("Restart to update looks as if the app restarts, and a failed call brings the old text back", async () => {
    const page = await showUpdatePage({ status: "downloaded", store: true });
    const answer = holdAnswer(page, "restartToUpdate");
    await press(find());
    const waiting = { text: "Restarting…", name: "Restarting to install the update", off: true };
    expect(shownButton(sidebarButton())).toEqual(waiting);
    expect(shownButton(settingsButton())).toEqual(waiting);
    expect(sidebarButton()).toHaveAttribute("aria-busy", "true");
    expect(settingsText().textContent).toBe("Restarting to install the update");

    await answer.fail();
    const ready = { text: "Restart to update", name: "Restart to update", off: false };
    expect(shownButton(sidebarButton())).toEqual(ready);
    expect(shownButton(settingsButton())).toEqual(ready);
    expect(settingsText().textContent).toBe("An update is ready");
  });

  it("Restart to update of a Store update with a version says so at once too", async () => {
    const version = "0.18.0";
    const page = await showUpdatePage({ status: "downloaded", version, store: true });
    const answer = holdAnswer(page, "restartToUpdate");
    await press(find());
    expect(shownButton(settingsButton())).toEqual({
      text: "Restarting…",
      name: "Restarting to install version 0.18.0",
      off: true,
    });
    expect(settingsText().textContent).toBe("Restarting to install version 0.18.0");

    await answer.fail();
    expect(shownButton(settingsButton())).toEqual({
      text: "Restart to update",
      name: "Restart to update to version 0.18.0",
      off: false,
    });
  });

  it("on a Mac, Settings keeps its text until the update installs", async () => {
    const version = "0.18.0";
    const page = await showUpdatePage({ status: "downloaded", version });
    holdAnswer(page, "restartToUpdate");
    await press(find());
    expect(shownButton(settingsButton())).toEqual({
      text: "Restart to update",
      name: "Restart to update to version 0.18.0",
      off: true,
    });
    page.publish({ status: "installing", version });
    expect(settingsText().textContent).toBe("Restarting to install version 0.18.0");
  });
});

describe("the spoken text of the sidebar", () => {
  it("is empty while Download update is off, so that the same words are spoken again", async () => {
    const page = await showUpdatePage({ status: "available" });
    const spoken = [sidebarAnnouncement().textContent];
    for (const state of [
      { status: "asking-store" },
      { status: "asking-permission" },
      { status: "available" },
    ] as const) {
      page.publish(state);
      spoken.push(sidebarAnnouncement().textContent);
    }
    expect(spoken).toEqual(["Download update", "", "", "Download update"]);
  });

  it("does not come back each time Settings finishes saving", async () => {
    await showUpdatePage({ status: "available" });
    act(() => useEnduragentStore.getState().patchSettings({ savingOwners: ["synthetic-save"] }));
    expect(shownButton(sidebarButton())?.off).toBe(true);
    expect(sidebarAnnouncement().textContent).toBe("Download update");
  });

  it("is busy only while the app restarts", async () => {
    const page = await showUpdatePage({ status: "asking-store" });
    expect(sidebarButton()).not.toHaveAttribute("aria-busy");
    page.publish({ status: "downloading", afterClick: true });
    expect(sidebarButton()).not.toHaveAttribute("aria-busy");
    page.publish({ status: "asking-restart" });
    expect(sidebarButton()).toHaveAttribute("aria-busy", "true");
  });
});

describe("an install that says which install call runs", () => {
  it.each(["silent", "window"] as const)(
    "breaks nothing without a version (%s)",
    async (installCall) => {
      await showUpdatePage({ status: "installing", installCall });
      const restarting = {
        text: "Restarting…",
        name: "Restarting to install the update",
        off: true,
      };
      expect(shownButton(sidebarButton())).toEqual(restarting);
      expect(shownButton(settingsButton())).toEqual(restarting);
      expect(settingsAnnouncement().textContent).toBe("Restarting to install the update");
    },
  );
});

describe("the usage ID of the sidebar button", () => {
  it.each([
    [{ status: "available" }, "sidebar.update.download"],
    [{ status: "available", notice: "not-started" }, "sidebar.update.download"],
    [{ status: "downloaded" }, "sidebar.update.restart"],
    [{ status: "downloaded", version: "0.18.0" }, "sidebar.update.restart"],
  ] satisfies readonly (readonly [DesktopUpdateState, string])[])(
    "of %j is %s",
    async (state, id) => {
      await showUpdatePage(state);
      expect(sidebarButton()).toHaveAttribute("data-usage", id);
      expect(settingsButton()).toHaveAttribute("data-usage", "settings.application.update");
    },
  );
});

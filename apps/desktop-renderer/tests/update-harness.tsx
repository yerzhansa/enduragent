import { act } from "@testing-library/react";
import { vi } from "vitest";
import { createUpdateSettingsAdapter } from "../src/state/adapters/update";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { EMPTY_SETTINGS_SURFACE } from "../src/state/settings-slice";
import { useEnduragentStore } from "../src/state/store";
import { ApplicationSection } from "../src/ui/settings/ApplicationSection";
import { Sidebar } from "../src/ui/sidebar/Sidebar";
import { createDesktopUpdateController, type DesktopUpdateState } from "../src/update/controller";
import { renderLocalized } from "./language-harness";

const START = useEnduragentStore.getState();

export function resetUpdatePage(): void {
  useEnduragentStore.setState(START, true);
}

function found<Found extends Element>(selector: string, within: ParentNode = document): Found {
  const element = within.querySelector<Found>(selector);
  if (element === null) throw new TypeError(`${selector} is not on the page`);
  return element;
}

export const sidebarButton = () => document.querySelector<HTMLButtonElement>(".update-button");
export const sidebarAnnouncement = () => found<HTMLElement>(".update-announcement");
export const activePageButton = () => found<HTMLElement>('nav [aria-current="page"]');
const applicationRow = () => found<HTMLElement>('section[aria-label="Application"]');
export const settingsText = () => found<HTMLElement>(".settings-row-detail", applicationRow());
export const settingsAnnouncement = () => found<HTMLElement>('[role="status"]', applicationRow());
export const settingsButton = () => applicationRow().querySelector("button");
export const settingsBar = () => applicationRow().querySelector('[role="progressbar"]');

export function isOff(button: HTMLButtonElement): boolean {
  return button.disabled || button.getAttribute("aria-disabled") === "true";
}

export async function showUpdatePage(initial: DesktopUpdateState) {
  let current = initial;
  let push = (_state: DesktopUpdateState): void => undefined;
  const answer = () => vi.fn(async (): Promise<DesktopUpdateState> => current);
  const bridge = {
    getUpdateState: answer(),
    checkForUpdates: answer(),
    downloadUpdate: answer(),
    restartToUpdate: answer(),
  };
  const adapter = createUpdateSettingsAdapter({
    publish: (update) => useEnduragentStore.getState().patchSettings({ update }),
  });
  const controller = createDesktopUpdateController({
    bridge: {
      ...bridge,
      onUpdateState(listener) {
        push = listener;
        return () => undefined;
      },
    },
    view: adapter.view,
  });
  useEnduragentStore.setState({
    activeView: "settings",
    onboarding: READY_ONBOARDING,
    settings: EMPTY_SETTINGS_SURFACE,
    settingsPorts: { update: adapter.port } as never,
  });
  renderLocalized(
    <>
      <Sidebar />
      <main>
        <ApplicationSection />
      </main>
    </>,
  );
  await act(() => controller.start());
  return {
    bridge,
    publish(state: DesktopUpdateState): void {
      current = state;
      act(() => push(state));
    },
    async settle(): Promise<void> {
      await act(async () => {
        for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
      });
    },
    calls: () => ({
      check: bridge.checkForUpdates.mock.calls.length,
      download: bridge.downloadUpdate.mock.calls.length,
      restart: bridge.restartToUpdate.mock.calls.length,
    }),
  };
}

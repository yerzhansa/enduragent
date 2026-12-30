import { createPhrasebook } from "@enduragent/i18n/messages";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { DesktopPlatformProjection } from "../src/platform-copy";
import { rendererPlatformProjection } from "../src/platform-copy";
import { unusableKeyFolderMessage } from "../src/ui/key-folder-message";
import {
  chooseLane,
  mountWizard,
  openApiKeyPanel,
  openTrainingPanel,
  panel,
  panelButton,
  resetOnboardingStore,
  saveModelKey,
  seedSecret,
  testBridge,
  type TestBridge,
  type UserEvent,
} from "./onboarding-harness";

const FOLDERS = [
  { reason: "key-folder-unusable", folder: "credentials-v1" },
  { reason: "telegram-folder-unusable", folder: "telegram-channel-v1" },
] as const;
const PLACES = (["settings", "coach"] as const).flatMap((placement) =>
  FOLDERS.map((entry) => ({ placement, ...entry })),
);
const FIX = [
  "How to fix the key folder",
  "Rename that folder and restart Enduragent. If keys are missing after that, add them again.",
].join("");
const sentence = (folder: string) => `Enduragent can’t use its key folder ${folder}.`;

function noAiBridge(): TestBridge {
  const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
  bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
  return bridge;
}

function errorLine(placement: "settings" | "coach"): HTMLElement {
  const line = document.querySelector<HTMLElement>(`#onboarding-error-${placement}`);
  if (line === null) throw new Error("the error line is not on screen");
  return line;
}

async function openKeyForm(user: UserEvent, placement: "settings" | "coach"): Promise<void> {
  if (placement === "settings") return openApiKeyPanel(user);
  await user.click(screen.getByRole("button", { name: "Choose AI" }));
  await user.click(screen.getByRole("button", { name: "Use an API key instead" }));
}

async function expectFix(line: HTMLElement): Promise<void> {
  const info = within(line).getByRole("button", { name: "How to fix the key folder" });
  await userEvent.setup().hover(info);
  await waitFor(() =>
    expect(document.querySelector('[data-slot="info-tooltip-content"]')).toHaveTextContent(FIX),
  );
}

describe("the sentence about a key folder that the app cannot use", () => {
  it("shows the path that the app found on this computer, letter for letter", async () => {
    const { say } = await createPhrasebook({ tag: "en", locale: "en-US" });
    const mac = rendererPlatformProjection();
    const withFolders = (keyFolder: string, telegramFolder: string): DesktopPlatformProjection => ({
      ...mac,
      keyFolders: {
        "key-folder-unusable": keyFolder,
        "telegram-folder-unusable": telegramFolder,
      },
    });
    const onMac = withFolders(
      "~/Library/Application Support/@enduragent/desktop/credentials-v1",
      "~/Library/Application Support/@enduragent/desktop/telegram-channel-v1",
    );
    const outsideHome = withFolders(
      "/Volumes/50% {folder}/credentials-v1",
      "/Volumes/<Keys> & 'more'/telegram-channel-v1",
    );

    expect(say(unusableKeyFolderMessage("key-folder-unusable", onMac))).toBe(
      sentence("~/Library/Application Support/@enduragent/desktop/credentials-v1"),
    );
    expect(say(unusableKeyFolderMessage("telegram-folder-unusable", onMac))).toBe(
      sentence("~/Library/Application Support/@enduragent/desktop/telegram-channel-v1"),
    );
    expect(say(unusableKeyFolderMessage("key-folder-unusable", outsideHome))).toBe(
      sentence("/Volumes/50% {folder}/credentials-v1"),
    );
    expect(say(unusableKeyFolderMessage("telegram-folder-unusable", outsideHome))).toBe(
      sentence("/Volumes/<Keys> & 'more'/telegram-channel-v1"),
    );
  });
});

describe("a setup step that the key folder stops", () => {
  afterEach(() => {
    resetOnboardingStore();
  });

  it.each(PLACES)(
    "names $folder and how to fix it when a key is not saved in $placement",
    async ({ placement, reason, folder }) => {
      const user = userEvent.setup();
      const bridge = noAiBridge();
      bridge.writeCredential.mockImplementation(async ({ slot }) => ({
        slot,
        status: "refused",
        reason,
      }));
      const wizard = mountWizard({ bridge, placement });
      await wizard.open();
      await openKeyForm(user, placement);
      seedSecret("anthropic", "synthetic-key");
      await saveModelKey(user);

      await waitFor(() => expect(errorLine(placement)).toHaveTextContent(sentence(folder)));
      expect(panel("api-key")?.contains(errorLine(placement))).toBe(true);
      expect(document.querySelector(".onboarding-error-announcer")).toHaveTextContent(
        sentence(folder),
      );
      await expectFix(errorLine(placement));
      wizard.controller.dispose();
    },
  );

  it.each(PLACES)(
    "names $folder under the Intervals.icu sign-in in $placement",
    async ({ placement, reason, folder }) => {
      const user = userEvent.setup();
      const bridge = noAiBridge();
      bridge.signInWithIntervals.mockResolvedValue({
        outcome: "refused",
        reason,
        current: { slot: "intervals-icu", state: "missing", runtimeState: null },
      });
      const wizard = mountWizard({ bridge, placement });
      await wizard.open();
      await openTrainingPanel(user);
      await user.click(panelButton("training", "Sign in with Intervals.icu"));

      await waitFor(() => expect(errorLine(placement)).toHaveTextContent(sentence(folder)));
      expect(panel("training")?.contains(errorLine(placement))).toBe(true);
      await expectFix(errorLine(placement));
      wizard.controller.dispose();
    },
  );

  it.each(FOLDERS)(
    "names $folder in the OpenRouter panel and keeps its buttons",
    async ({ reason, folder }) => {
      const user = userEvent.setup();
      const bridge = noAiBridge();
      bridge.openRouterSignIn.mockImplementationOnce(async ({ operationId }) => ({
        status: "refused",
        operationId,
        reason,
      }));
      const wizard = mountWizard({ bridge });
      await wizard.open();
      await chooseLane(user, "openrouter");
      const openRouter = () => within(panel("openrouter") as HTMLElement);
      await user.click(openRouter().getByRole("button", { name: "Sign in with OpenRouter" }));

      const status = await waitFor(() => openRouter().getByRole("status"));
      expect(status).toHaveTextContent(sentence(folder));
      expect(status).toHaveClass("text-danger");
      await expectFix(status);
      expect(openRouter().getByRole("button", { name: "Cancel" })).toBeEnabled();
      await user.click(openRouter().getByRole("button", { name: "Open my keys on OpenRouter" }));
      expect(bridge.openOpenRouterPage).toHaveBeenCalledWith("keys");
      await user.click(openRouter().getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(bridge.openRouterSignIn).toHaveBeenCalledTimes(2));
      act(() => wizard.controller.dispose());
    },
  );

  it("has no help button beside any other error", async () => {
    const user = userEvent.setup();
    const bridge = noAiBridge();
    bridge.writeCredential.mockImplementation(async ({ slot }) => ({
      slot,
      status: "refused",
      reason: "encryption-unavailable",
    }));
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await openApiKeyPanel(user);
    seedSecret("anthropic", "synthetic-key");
    await saveModelKey(user);

    await waitFor(() =>
      expect(errorLine("settings")).toHaveTextContent(
        "macOS encryption is unavailable. Make sure Keychain is available, then try again.",
      ),
    );
    expect(errorLine("settings").querySelector("button")).toBeNull();
    wizard.controller.dispose();
  });
});

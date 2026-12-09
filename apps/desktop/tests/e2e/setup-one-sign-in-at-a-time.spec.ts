import { openView, settingsSetup } from "../helpers/coach-setup.js";
import { recordScreencast } from "../helpers/screencast.js";
import { expect, test } from "./fixtures/chat-desktop.js";

test.describe("first-run setup runs one sign-in at a time", () => {
  test.use({ durableTrainingData: false });

  test("locks the Intervals.icu controls while the OpenRouter sign-in waits for the browser", async ({
    chatDesktop,
  }, info) => {
    const { page } = chatDesktop;
    const stopScreencast = await recordScreencast(page.context(), page, {
      testInfo: { retry: info.retry },
    });
    try {
      await openView(page, "Settings");
      const setup = settingsSetup(page);
      const connect = setup.locator('[data-setup-trigger="training"]');
      const training = setup.locator('[data-setup-panel="training"]');
      const intervalsSignIn = training.getByRole("button", {
        name: "Sign in with Intervals.icu",
        exact: true,
      });
      const importFiles = training.getByRole("button", {
        name: "Import ride files instead",
        exact: true,
      });
      await connect.click();
      await expect(intervalsSignIn).toBeEnabled();
      await expect(importFiles).toBeEnabled();

      await setup.locator('[data-setup-trigger="ai"]').click();
      await page.locator('[data-setup-menu="ai"] [data-lane="openrouter"]').click();
      const openRouter = setup.locator('[data-setup-panel="openrouter"]');
      await openRouter
        .getByRole("button", { name: "Sign in with OpenRouter", exact: true })
        .click();
      await expect(openRouter.getByRole("button", { name: "Waiting for browser…" })).toBeDisabled();
      await expect.poll(async () => (await chatDesktop.openedExternalUrls()).length).toBe(1);
      await expect(training).toBeVisible();
      await page.screenshot({ path: info.outputPath("openrouter-waiting.png") });

      await expect
        .soft(connect, "Connect Intervals.icu stays clickable while OpenRouter waits")
        .toBeDisabled();
      await expect
        .soft(intervalsSignIn, "Sign in with Intervals.icu stays clickable while OpenRouter waits")
        .toBeDisabled();
      await expect
        .soft(importFiles, "Import ride files instead stays clickable while OpenRouter waits")
        .toBeDisabled();
      await expect(
        openRouter.getByRole("button", { name: "Open the sign-in page again", exact: true }),
      ).toBeEnabled();
      await expect(
        openRouter.getByRole("button", { name: "Enter a code instead", exact: true }),
      ).toBeEnabled();

      await openRouter.getByRole("button", { name: "Cancel sign-in", exact: true }).click();
      await expect(
        openRouter.getByRole("button", { name: "Sign in with OpenRouter", exact: true }),
      ).toBeEnabled();
      await expect(connect).toBeEnabled();
      await expect(intervalsSignIn).toBeEnabled();
      await expect(importFiles).toBeEnabled();
      await page.screenshot({ path: info.outputPath("openrouter-cancelled.png") });
    } finally {
      await stopScreencast(info.outputPath("video.webm")).catch(() => undefined);
    }
  });
});

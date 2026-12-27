import type { Locator, Page } from "@playwright/test";
import { fakeFeedbackMailbox } from "../helpers/fake-feedback-mailbox.js";
import type { CapturedUsageEvent } from "../helpers/usage-events-worker.js";
import { expect, test } from "./fixtures/open-on-coach-desktop.js";

const NOTE = "The power chart is hard to read when a workout has many short steps.";
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const EXPECTED_OS =
  process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
const OS_VERSION_SENT = EXPECTED_OS !== "linux";
const EXPECTED_ARCH = process.arch === "arm64" ? "arm64" : "x64";
const APP_STATE_TIMEOUT_MS = 40_000;

function named(events: readonly CapturedUsageEvent[], name: string): CapturedUsageEvent[] {
  return events.filter((entry) => entry.event === name);
}

function own(entry: CapturedUsageEvent, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, entry.properties[key]]));
}

function controls(events: readonly CapturedUsageEvent[]): unknown[] {
  return named(events, "control_used").map((entry) => entry.properties.control);
}

function sidebar(page: Page, name: string): Locator {
  return page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true });
}

test.describe("Richer usage events", () => {
  test("every event names the version, OS version, chip type and session it came from", async ({
    openOnCoach,
  }) => {
    const { page, application, usageEvents } = openOnCoach;
    const version = await application.evaluate(({ app }) => app.getVersion());

    await sidebar(page, "Calendar").click();
    await expect
      .poll(() => named(usageEvents, "page_opened").map((entry) => entry.properties.page))
      .toContain("calendar");

    expect(usageEvents[0]?.event).toBe("app_opened");
    expect(usageEvents[0]?.properties.launch).toBe("user");
    const session = usageEvents[0]?.properties.$session_id;
    expect(session).toMatch(SESSION_ID);
    for (const entry of usageEvents) {
      expect(entry.properties, entry.event).toMatchObject({
        surface: "desktop",
        app_version: version,
        os: EXPECTED_OS,
        ...(OS_VERSION_SENT ? { os_version: expect.stringMatching(/^\d{1,3}$/u) } : {}),
        arch: EXPECTED_ARCH,
        $session_id: session,
      });
    }
    expect(named(usageEvents, "app_updated"), "a first launch is not an update").toEqual([]);
    expect(openOnCoach.usageEventsRefused, "the events address refused nothing").toEqual([]);
  });

  test("a pressed control is sent by its fixed id, never by its label", async ({ openOnCoach }) => {
    const { page, usageEvents } = openOnCoach;

    await sidebar(page, "Calendar").click();
    await sidebar(page, "Settings").click();

    await expect
      .poll(() => controls(usageEvents))
      .toEqual(["sidebar.view.open", "sidebar.view.open"]);
    for (const entry of named(usageEvents, "control_used")) {
      expect(Object.keys(own(entry, "control"))).toEqual(["control"]);
      expect(JSON.stringify(entry.properties)).not.toMatch(/Calendar|Settings/u);
    }
    expect(openOnCoach.usageEventsRefused).toEqual([]);
  });

  test("a sent feedback note is linked to this session's events by its id, without its text", async ({
    openOnCoach,
  }) => {
    const { page, usageEvents } = openOnCoach;
    const mailbox = await fakeFeedbackMailbox(openOnCoach.application);
    await sidebar(page, "Calendar").click();

    await page.getByRole("button", { name: "Feedback", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Send feedback" });
    await expect(form).toBeVisible();
    const info = form.getByRole("button", { name: "How your note links to usage data" });
    await expect(async () => {
      await page.mouse.move(0, 0);
      await info.hover();
      await expect(
        page.getByText(
          "While Share usage data is on, your note is linked to this session’s anonymous usage data.",
        ),
      ).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await openOnCoach.shot("feedback-info-open");
    await form.getByRole("textbox", { name: "Your note" }).fill(NOTE);
    await form.getByRole("button", { name: "Send", exact: true }).click();
    await expect(form.getByRole("status")).toHaveText("Thanks — we received your note.");

    const [received] = (await mailbox.received()) as readonly { readonly id: string }[];
    await expect.poll(() => named(usageEvents, "feedback_sent").length).toBe(1);
    expect(named(usageEvents, "feedback_opened").map((entry) => own(entry, "page"))).toEqual([
      { page: "calendar" },
    ]);
    const [sent] = named(usageEvents, "feedback_sent");
    expect(own(sent as CapturedUsageEvent, "page", "feedback_id")).toEqual({
      page: "calendar",
      feedback_id: received?.id,
    });
    expect(sent?.properties.$session_id).toBe(usageEvents[0]?.properties.$session_id);
    expect(JSON.stringify(usageEvents)).not.toContain(NOTE);
    expect(openOnCoach.usageEventsRefused).toEqual([]);
  });

  test("a failed feedback note sends an error event and no link", async ({ openOnCoach }) => {
    const { page, usageEvents } = openOnCoach;
    const mailbox = await fakeFeedbackMailbox(openOnCoach.application);
    await mailbox.answerWith(503);

    await page.getByRole("button", { name: "Feedback", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Send feedback" });
    await form.getByRole("textbox", { name: "Your note" }).fill(NOTE);
    await form.getByRole("button", { name: "Send", exact: true }).click();
    await expect(form.getByRole("alert")).toBeVisible();

    await expect
      .poll(() => named(usageEvents, "error_shown").map((entry) => entry.properties.where))
      .toEqual(["feedback.send-failed"]);
    expect(named(usageEvents, "feedback_sent")).toEqual([]);
    expect(JSON.stringify(usageEvents)).not.toContain(NOTE);
  });

  test("the app sends its settings once after it settles, and not again on the next launch that day", async ({
    openOnCoach,
  }) => {
    test.setTimeout(150_000);
    const { usageEvents } = openOnCoach;

    await expect
      .poll(() => named(usageEvents, "app_state").length, { timeout: APP_STATE_TIMEOUT_MS })
      .toBe(1);
    const [state] = named(usageEvents, "app_state");
    expect(
      own(
        state as CapturedUsageEvent,
        "intervals",
        "has_plan",
        "telegram",
        "language",
        "units",
        "appearance",
        "updates",
      ),
    ).toEqual({
      intervals: "not-connected",
      has_plan: "no",
      telegram: "off",
      language: "en",
      units: "metric",
      appearance: expect.stringMatching(/^(?:system|light|dark)$/u),
      updates: expect.stringMatching(/^(?:on|off)$/u),
    });

    const before = usageEvents.length;
    const page = await openOnCoach.relaunch();
    await expect
      .poll(() => named(usageEvents.slice(before), "page_opened").length)
      .toBeGreaterThan(0);
    await page.waitForTimeout(20_000);
    expect(named(usageEvents, "app_state"), "one state event per local day").toHaveLength(1);
    expect(named(usageEvents, "app_updated"), "the same version is not an update").toEqual([]);
    expect(usageEvents.at(-1)?.properties.$session_id, "a relaunch keeps the session").toBe(
      usageEvents[0]?.properties.$session_id,
    );
    expect(openOnCoach.usageEventsRefused).toEqual([]);
  });
});

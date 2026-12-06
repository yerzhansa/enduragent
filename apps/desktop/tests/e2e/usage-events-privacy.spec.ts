import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Locator, Page } from "@playwright/test";
import { expect, test as chatTest } from "./fixtures/chat-desktop.js";
import { test as firstRunTest } from "./fixtures/first-run-desktop.js";

const QUIET_MS = 1_500;
const UNDO_MS = 8_000;
const CI_VARIABLES = [
  "CI",
  "CONTINUOUS_INTEGRATION",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "CIRCLECI",
  "TRAVIS",
  "BUILDKITE",
  "JENKINS_URL",
  "TF_BUILD",
  "TEAMCITY_VERSION",
  "CODEBUILD_BUILD_ID",
  "APPVEYOR",
  "BITBUCKET_BUILD_NUMBER",
  "DRONE",
  "SEMAPHORE",
] as const;
const SWITCHES_CLEARED: Readonly<Record<string, string>> = Object.freeze({
  ...Object.fromEntries(CI_VARIABLES.map((name) => [name, ""])),
  DO_NOT_TRACK: "",
  ENDURAGENT_TELEMETRY: "",
});
const BODY_KEYS = ["app_version", "event", "install_id", "os", "properties", "surface"];

interface EventRecorder {
  readonly endpoint: string;
  readonly requests: Array<{ readonly method: string; readonly path: string }>;
  readonly bodies: Array<Record<string, unknown>>;
  close(): Promise<void>;
}

async function startRecorder(): Promise<EventRecorder> {
  const requests: Array<{ readonly method: string; readonly path: string }> = [];
  const bodies: Array<Record<string, unknown>> = [];
  const server = createServer((request, response) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      text += chunk;
    });
    request.on("end", () => {
      requests.push({ method: request.method ?? "", path: request.url ?? "" });
      const parsed: unknown = text.length === 0 ? {} : JSON.parse(text);
      bodies.push(parsed as Record<string, unknown>);
      response.writeHead(202).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}/v1/events`,
    requests,
    bodies,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface UsageFixtures {
  readonly recorder: EventRecorder;
  readonly usageEnv: Readonly<Record<string, string>>;
}

const test = chatTest.extend<UsageFixtures>({
  usageEnv: [{}, { option: true }],
  recorder: async ({ playwright: _playwright }, use) => {
    const recorder = await startRecorder();
    await use(recorder);
    await recorder.close();
  },
  desktopExtraEnv: async ({ recorder, usageEnv }, use) => {
    await use({
      ...SWITCHES_CLEARED,
      ENDURAGENT_USAGE_EVENTS_ENDPOINT: recorder.endpoint,
      ...usageEnv,
    });
  },
});

const setupTest = firstRunTest.extend<UsageFixtures>({
  usageEnv: [{}, { option: true }],
  recorder: async ({ playwright: _playwright }, use) => {
    const recorder = await startRecorder();
    await use(recorder);
    await recorder.close();
  },
  desktopExtraEnv: async ({ recorder, usageEnv }, use) => {
    await use({
      ...SWITCHES_CLEARED,
      ENDURAGENT_USAGE_EVENTS_ENDPOINT: recorder.endpoint,
      ...usageEnv,
    });
  },
});

async function expectClickable(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  await expect(locator).toBeEnabled();
  const hit = await locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const inside = x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight;
    const top = document.elementFromPoint(x, y);
    return inside && top !== null && (top === element || element.contains(top));
  });
  expect(hit).toBe(true);
}

async function expectNothingSent(page: Page, recorder: EventRecorder): Promise<void> {
  await page.waitForTimeout(QUIET_MS);
  expect(recorder.requests).toEqual([]);
}

function navigation(page: Page): Locator {
  return page.getByRole("navigation", { name: "Main navigation" });
}

async function openPage(page: Page, name: "Coach" | "Calendar" | "Settings"): Promise<void> {
  await navigation(page).getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true }).first()).toBeVisible();
}

function noticeCard(page: Page): Locator {
  return page.getByRole("region", { name: "Enduragent now sends anonymous usage data" });
}

function privacySwitch(page: Page): Locator {
  return page
    .getByRole("region", { name: "Privacy" })
    .getByRole("switch", { name: "Share usage data" });
}

setupTest.describe("usage notice during setup", () => {
  setupTest(
    "shows the notice under setup, turns sharing off there and sends nothing",
    async ({ firstRunDesktop, recorder }) => {
      const { page } = firstRunDesktop;
      const notice = page.locator('[data-usage-notice="setup"]');
      await expect(notice).toHaveAttribute("data-state", "on");
      await expect(notice).toContainText(
        "Enduragent sends anonymous usage data, like which pages you open, so we can see what to improve. It never sends your messages, Plan, rides or keys.",
      );
      await expect(notice).toContainText("You can change this any time in Settings › Privacy.");
      await expectClickable(notice.getByRole("link", { name: "What we send" }));
      const turnOff = notice.getByRole("button", { name: "Turn off" });
      await expectClickable(turnOff);
      await turnOff.click();
      await expect(notice).toHaveAttribute("data-state", "off");
      await expect(notice).toContainText(
        "Usage data is off. Only a daily check-in is still sent: the app version, your OS and a random ID.",
      );
      await expectClickable(notice.getByRole("button", { name: "Turn back on" }));
      await expectNothingSent(page, recorder);
    },
  );
});

test.describe("usage notice after setup", () => {
  test("sends nothing until OK, then sends the held and new events", async ({
    chatDesktop,
    recorder,
  }) => {
    const { page, coach } = chatDesktop;
    const card = noticeCard(page);
    await expect(card).toBeVisible();
    await expect(card).toContainText(
      "Like which pages you open, so we can see what to improve. Never your messages, Plan, rides or keys.",
    );
    await expectClickable(card.getByRole("link", { name: "What we send" }));
    await expectClickable(card.getByRole("button", { name: "Turn off" }));
    await expectClickable(page.getByRole("combobox", { name: "Message your coach" }));

    await openPage(page, "Settings");
    await expect(page.locator('[data-usage-notice="card"]')).toHaveCount(1);
    await expectClickable(noticeCard(page).getByRole("button", { name: "OK" }));
    await expect(privacySwitch(page)).toBeChecked();
    await openPage(page, "Coach");
    await expectNothingSent(page, recorder);

    const ok = card.getByRole("button", { name: "OK" });
    await expectClickable(ok);
    await ok.click();
    await expect(card).toHaveCount(0);
    await expect
      .poll(() => recorder.bodies.map((body) => body.event), { timeout: 10_000 })
      .toEqual(["app_opened", "page_opened", "page_opened", "page_opened"]);
    expect(recorder.bodies.map((body) => body.properties)).toEqual([
      {},
      { page: "chat" },
      { page: "settings" },
      { page: "chat" },
    ]);

    const prompt = "Synthetic usage check message.";
    await page.getByRole("combobox", { name: "Message your coach" }).fill(prompt);
    await page.getByRole("button", { name: "Send message" }).click();
    await coach.waitForPrompt(prompt);
    coach.emitText("Synthetic reply.");
    coach.finish("Synthetic reply.");
    await expect
      .poll(() => recorder.bodies.map((body) => body.event).slice(4), { timeout: 10_000 })
      .toEqual(["message_sent"]);

    for (const [index, body] of recorder.bodies.entries()) {
      expect(Object.keys(body).sort()).toEqual(BODY_KEYS);
      expect(body).toMatchObject({ surface: "desktop", os: "macos" });
      expect(typeof body.app_version).toBe("string");
      expect(body.install_id).toMatch(/^[0-9a-f]{64}$/u);
      expect(body.install_id).toBe(recorder.bodies[0]?.install_id);
      expect(recorder.requests[index]).toEqual({ method: "POST", path: "/v1/events" });
    }
    expect(JSON.stringify(recorder.bodies)).not.toContain(prompt);
    expect(JSON.stringify(recorder.bodies)).not.toContain("Synthetic reply.");
  });

  test("ADR-0093: a first message sends message_sent and no conversation_started", async ({
    chatDesktop,
    recorder,
  }) => {
    const { page, coach } = chatDesktop;
    const ok = noticeCard(page).getByRole("button", { name: "OK" });
    await expectClickable(ok);
    await ok.click();
    await expect
      .poll(() => recorder.bodies.map((body) => body.event), { timeout: 10_000 })
      .toEqual(["app_opened", "page_opened"]);

    const prompt = "First message to the coach.";
    await page.getByRole("combobox", { name: "Message your coach" }).fill(prompt);
    await page.getByRole("button", { name: "Send message" }).click();
    await coach.waitForPrompt(prompt);
    coach.emitText("First reply.");
    coach.finish("First reply.");
    await expect
      .poll(() => recorder.bodies.map((body) => body.event).slice(2), { timeout: 10_000 })
      .toEqual(["message_sent"]);
    expect(recorder.bodies.map((body) => body.event)).not.toContain("conversation_started");
  });

  test("drops everything held when the athlete turns it off, with Undo for 8 seconds", async ({
    chatDesktop,
    recorder,
  }) => {
    const { page } = chatDesktop;
    const card = noticeCard(page);
    await openPage(page, "Calendar");
    await openPage(page, "Coach");
    const turnOff = card.getByRole("button", { name: "Turn off" });
    await expectClickable(turnOff);
    await turnOff.click();

    const undo = page.locator('[data-usage-notice="undo"]');
    await expect(undo).toContainText(
      "Usage data is off. Only a daily check-in is still sent: the app version, your OS and a random ID.",
    );
    await expectClickable(undo.getByRole("button", { name: "Undo" }));
    await expect(card).toHaveCount(0);
    await page.waitForTimeout(UNDO_MS + 500);
    await expect(undo).toHaveCount(0);

    await openPage(page, "Settings");
    await expect(privacySwitch(page)).not.toBeChecked();
    await expect(page.locator("[data-settings-privacy]")).toContainText(
      "Off. Only a daily check-in is still sent: the app version, your OS and a random ID.",
    );
    await openPage(page, "Calendar");
    await openPage(page, "Coach");
    await expectNothingSent(page, recorder);
  });
});

test.describe("usage events with ENDURAGENT_NO_USAGE_PING=1", () => {
  test.use({ usageEnv: { ENDURAGENT_NO_USAGE_PING: "1" } });

  test("never claims a daily check-in once usage data is off", async ({
    chatDesktop,
    recorder,
  }) => {
    const { page } = chatDesktop;
    const card = noticeCard(page);
    const turnOff = card.getByRole("button", { name: "Turn off" });
    await expectClickable(turnOff);
    await turnOff.click();

    const undo = page.locator('[data-usage-notice="undo"]');
    await expect(undo).toHaveText(
      /^Usage data is off\. The daily check-in is off too \(ENDURAGENT_NO_USAGE_PING=1\)\.\s*Undo$/u,
    );
    await expectClickable(undo.getByRole("button", { name: "Undo" }));

    await openPage(page, "Settings");
    const section = page.locator("[data-settings-privacy]");
    await expect(section).toHaveAttribute("data-state", "off");
    await expect(section).toContainText(
      "Off. The daily check-in is off too (ENDURAGENT_NO_USAGE_PING=1).",
    );
    await expect(section).not.toContainText("still sent");
    await expect(section).not.toContainText("a check-in with the app version");
    await expect(privacySwitch(page)).not.toBeChecked();
    await expectNothingSent(page, recorder);
  });
});

for (const [variable, value] of [
  ["DO_NOT_TRACK", "1"],
  ["ENDURAGENT_TELEMETRY", "0"],
] as const) {
  test.describe(`usage events with ${variable}=${value}`, () => {
    test.use({ usageEnv: { [variable]: value } });

    test("shows no notice, locks the switch off and sends nothing", async ({
      chatDesktop,
      recorder,
    }) => {
      const { page } = chatDesktop;
      await expect(page.getByRole("combobox", { name: "Message your coach" })).toBeVisible();
      await expect(page.locator("[data-usage-notice]")).toHaveCount(0);

      await openPage(page, "Settings");
      const section = page.locator("[data-settings-privacy]");
      await expect(section).toHaveAttribute("data-state", "managed");
      await expect(section).toContainText(
        `Off because ${variable}=${value} is set on this computer. Only a daily check-in is still sent. Change it outside Enduragent.`,
      );
      const toggle = privacySwitch(page);
      await expect(toggle).toBeVisible();
      await expect(toggle).toBeDisabled();
      await expect(toggle).not.toBeChecked();
      await expect(page.locator("[data-usage-notice]")).toHaveCount(0);

      await openPage(page, "Calendar");
      await openPage(page, "Coach");
      await expectNothingSent(page, recorder);
    });
  });
}

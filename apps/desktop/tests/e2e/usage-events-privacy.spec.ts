import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { recordScreencast } from "../helpers/screencast.js";
import { expect, test as chatTest } from "./fixtures/chat-desktop.js";
import { test as firstRunTest } from "./fixtures/first-run-desktop.js";

const QUIET_MS = 1_500;
const EXPECTED_OS =
  process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
const SETUP_USAGE_LINE_TEXT =
  "Enduragent shares anonymous usage data, never your messages, Plan, rides or keys. What we send · Turn off in Settings";
const PRIVACY_HREF = "https://enduragent.icu/privacy.html";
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
const BODY_KEYS = [
  "app_version",
  "arch",
  "event",
  "install_id",
  "os",
  ...(EXPECTED_OS === "linux" ? [] : ["os_version"]),
  "properties",
  "session_id",
  "surface",
];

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

async function recordPageVideo(
  page: Page,
  testInfo: TestInfo,
  run: () => Promise<void>,
): Promise<void> {
  const stopVideo = await recordScreencast(page.context(), page, { testInfo });
  try {
    await run();
  } finally {
    await stopVideo(testInfo.outputPath("video.webm")).catch(() => {});
  }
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
  chatDesktop: async ({ chatDesktop }, use, testInfo) => {
    await recordPageVideo(chatDesktop.page, testInfo, () => use(chatDesktop));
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
  firstRunDesktop: async ({ firstRunDesktop }, use, testInfo) => {
    await recordPageVideo(firstRunDesktop.page, testInfo, () => use(firstRunDesktop));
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

function expectValidEnvelopes(recorder: EventRecorder): void {
  for (const [index, body] of recorder.bodies.entries()) {
    expect(Object.keys(body).sort()).toEqual(BODY_KEYS);
    expect(body).toMatchObject({ surface: "desktop", os: EXPECTED_OS });
    expect(typeof body.app_version).toBe("string");
    expect(body.install_id).toMatch(/^[0-9a-f]{64}$/u);
    expect(body.install_id).toBe(recorder.bodies[0]?.install_id);
    expect(recorder.requests[index]).toEqual({ method: "POST", path: "/v1/events" });
  }
}

function navigation(page: Page): Locator {
  return page.getByRole("navigation", { name: "Main navigation" });
}

async function openPage(page: Page, name: "Coach" | "Calendar" | "Settings"): Promise<void> {
  await navigation(page).getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true }).first()).toBeVisible();
}

function privacySwitch(page: Page): Locator {
  return page
    .getByRole("region", { name: "Privacy" })
    .getByRole("switch", { name: "Share usage data" });
}

function writeUsageState(contents: string): (athleteHome: string) => Promise<void> {
  return async (athleteHome) => {
    await writeFile(join(athleteHome, "usage-events.json"), contents, { mode: 0o600 });
  };
}

async function waitForPageOpened(
  recorder: EventRecorder,
  pageName: "chat" | "calendar" | "activity-review" | "settings",
): Promise<void> {
  await expect
    .poll(
      () =>
        recorder.bodies.some(
          (body) =>
            body.event === "page_opened" &&
            (body.properties as Record<string, unknown> | undefined)?.page === pageName,
        ),
      { timeout: 10_000 },
    )
    .toBe(true);
}

setupTest.describe("usage events from first launch", () => {
  setupTest(
    "first launch sends usage events immediately with the Setup card footer line, and Turn off in Settings stops further events",
    async ({ firstRunDesktop, recorder }) => {
      const { page } = firstRunDesktop;
      await expect(page.locator('[data-coach-card="setup"]')).toBeVisible();
      await expect(
        page.locator('[data-usage-notice="card"]'),
        "ADR-0095 Slice 2: first launch must not show the legacy usage notice card",
      ).toHaveCount(0);
      await expect(
        page.locator('[data-usage-notice="undo"]'),
        "ADR-0095 Slice 2: first launch must not show the legacy usage undo bar",
      ).toHaveCount(0);

      const setupLine = page.locator('[data-coach-card="setup"] [data-usage-notice="setup-line"]');
      await expect(
        setupLine,
        "ADR-0095 Slice 2: Setup card must render the usage footer line",
      ).toBeVisible();
      await expect(
        setupLine,
        "ADR-0095 Slice 2: Setup card usage footer line copy must match",
      ).toHaveText(SETUP_USAGE_LINE_TEXT);

      const whatWeSend = setupLine.getByRole("link", { name: "What we send" });
      await expectClickable(whatWeSend);
      await expect(
        whatWeSend,
        "ADR-0095 Slice 2: What we send link must point to the privacy page",
      ).toHaveAttribute("href", PRIVACY_HREF);

      const turnOffInSettings = setupLine.getByRole("button", { name: "Turn off in Settings" });
      await expectClickable(turnOffInSettings);

      await expect
        .poll(() => recorder.bodies.map((body) => body.event), {
          timeout: 10_000,
          message:
            "ADR-0095 Slice 2: first launch must send app_opened and page_opened immediately without clicking OK",
        })
        .toEqual(["app_opened", "page_opened", "setup_shown"]);
      expect(recorder.bodies.map((body) => body.properties)).toEqual([
        { launch: "user" },
        { page: "chat" },
        {},
      ]);
      expectValidEnvelopes(recorder);

      await turnOffInSettings.click();
      await expect(
        page.locator("[data-shell]"),
        "ADR-0095 Slice 2: Turn off in Settings must open Settings",
      ).toHaveAttribute("data-view", "settings");
      const section = page.locator("[data-settings-privacy]");
      await expect(section).toBeVisible();
      await expect(section).toHaveAttribute("data-state", "on");
      await expect(
        page.locator("#settings-privacy"),
        "ADR-0095 Slice 2: Turn off in Settings must focus the Privacy section",
      ).toBeFocused();
      const toggle = privacySwitch(page);
      await expect(toggle).toBeChecked();
      await waitForPageOpened(recorder, "settings");

      await toggle.click();
      await expect(section).toHaveAttribute("data-state", "off");
      await expect(toggle).not.toBeChecked();

      await openPage(page, "Coach");
      await expect(
        page.locator("[data-usage-notice]"),
        "ADR-0095 Slice 2: turning usage sharing off must hide the Setup card usage line",
      ).toHaveCount(0);

      const countAfterOff = recorder.requests.length;
      await openPage(page, "Settings");
      await openPage(page, "Coach");
      await page.waitForTimeout(QUIET_MS);
      expect(
        recorder.requests.length,
        "ADR-0095 Slice 2: no usage events may be sent after turning sharing off in Settings",
      ).toBe(countAfterOff);
    },
  );
});

setupTest.describe(
  "existing usage-events.json with sharing on and noticeAcknowledged false",
  () => {
    setupTest.use({
      desktopPrepareHome: async ({ playwright: _playwright }, use) => {
        await use(
          writeUsageState('{"schemaVersion":1,"sharing":true,"noticeAcknowledged":false}\n'),
        );
      },
    });

    setupTest(
      "existing usage-events.json with noticeAcknowledged: false keeps sharing on and sends immediately",
      async ({ firstRunDesktop, recorder }) => {
        const { page } = firstRunDesktop;
        await expect(page.locator('[data-coach-card="setup"]')).toBeVisible();
        await expect(
          page.locator('[data-usage-notice="card"]'),
          "ADR-0095 Slice 2: unacknowledged existing state must not show the legacy usage notice card",
        ).toHaveCount(0);
        await expect(
          page.locator('[data-usage-notice="setup-line"]'),
          "ADR-0095 Slice 2: unacknowledged existing state with sharing true must show the Setup usage line",
        ).toBeVisible();

        await expect
          .poll(() => recorder.bodies.map((body) => body.event), {
            timeout: 10_000,
            message:
              "ADR-0095 Slice 2: existing sharing: true state with noticeAcknowledged: false must send immediately",
          })
          .toEqual(["app_opened", "page_opened", "setup_shown"]);

        await openPage(page, "Settings");
        await expect(page.locator("[data-settings-privacy]")).toHaveAttribute("data-state", "on");
        await expect(privacySwitch(page)).toBeChecked();
      },
    );
  },
);

setupTest.describe("existing usage-events.json with sharing false", () => {
  setupTest.use({
    desktopPrepareHome: async ({ playwright: _playwright }, use) => {
      await use(
        writeUsageState('{"schemaVersion":1,"sharing":false,"noticeAcknowledged":false}\n'),
      );
    },
  });

  setupTest(
    "existing usage-events.json with sharing: false stays off and hides the usage line",
    async ({ firstRunDesktop, recorder }) => {
      const { page } = firstRunDesktop;
      await expect(page.locator('[data-coach-card="setup"]')).toBeVisible();
      await expect(
        page.locator("[data-usage-notice]"),
        "ADR-0095 Slice 2: existing sharing: false state must hide the Setup usage line",
      ).toHaveCount(0);

      await openPage(page, "Settings");
      await expect(page.locator("[data-settings-privacy]")).toHaveAttribute("data-state", "off");
      await expect(privacySwitch(page)).not.toBeChecked();

      await openPage(page, "Coach");
      await expect(page.locator('[data-coach-card="setup"]')).toBeVisible();
      await expect(
        page.locator("[data-usage-notice]"),
        "ADR-0095 Slice 2: existing sharing: false state must keep the Setup usage line hidden after usage state loads",
      ).toHaveCount(0);
      await expectNothingSent(page, recorder);
    },
  );
});

test.describe("usage events on configured desktop", () => {
  test("configured desktop sends events from launch without a notice card, sends no message_sent from the window and no conversation_started, and stops when turned off in Settings", async ({
    chatDesktop,
    recorder,
  }) => {
    const { page, coach } = chatDesktop;
    await expect(
      page.locator("[data-usage-notice]"),
      "ADR-0095 Slice 2: configured desktop must not show a usage notice card or footer line",
    ).toHaveCount(0);

    await expect
      .poll(() => recorder.bodies.map((body) => body.event), {
        timeout: 10_000,
        message:
          "ADR-0095 Slice 2: configured desktop must send app_opened and page_opened from launch without clicking OK",
      })
      .toEqual(["app_opened", "page_opened"]);
    expect(recorder.bodies.map((body) => body.properties)).toEqual([
      { launch: "user" },
      { page: "chat" },
    ]);

    const prompt = "Synthetic usage check message.";
    await page.getByRole("textbox", { name: "Message your coach" }).fill(prompt);
    await page.getByRole("button", { name: "Send message" }).click();
    await coach.waitForPrompt(prompt);
    coach.emitText("Synthetic reply.");
    coach.finish("Synthetic reply.");
    await expect(page.getByText("Synthetic reply.", { exact: true })).toBeVisible();
    expect(
      recorder.bodies
        .slice(2)
        .map((body) => (body.event === "control_used" ? body.properties : body.event)),
      "ADR-0095 Slice 3: the app window sends the Send press and no message_sent; the coach process sends that once the AI accepts the message (waiting-messages.spec.ts)",
    ).toEqual([{ control: "chat.composer.send" }]);

    expect(recorder.bodies.map((body) => body.event)).not.toContain("conversation_started");
    expect(JSON.stringify(recorder.bodies)).not.toContain(prompt);
    expect(JSON.stringify(recorder.bodies)).not.toContain("Synthetic reply.");
    expectValidEnvelopes(recorder);

    await openPage(page, "Settings");
    const section = page.locator("[data-settings-privacy]");
    const toggle = privacySwitch(page);
    await expect(toggle).toBeChecked();
    await waitForPageOpened(recorder, "settings");
    await toggle.click();
    await expect(section).toHaveAttribute("data-state", "off");
    await expect(section).toContainText(
      "Off. Only a daily check-in is still sent: the app version, your OS and a random ID.",
    );
    await expect(toggle).not.toBeChecked();

    const countAfterOff = recorder.requests.length;
    await openPage(page, "Calendar");
    await openPage(page, "Coach");
    await page.waitForTimeout(QUIET_MS);
    expect(
      recorder.requests.length,
      "ADR-0095 Slice 2: no usage events may be sent after turning sharing off in Settings",
    ).toBe(countAfterOff);
  });
});

test.describe("usage events with ENDURAGENT_NO_USAGE_PING=1", () => {
  test.use({ usageEnv: { ENDURAGENT_NO_USAGE_PING: "1" } });

  test("ENDURAGENT_NO_USAGE_PING=1 never claims a daily check-in once usage data is turned off in Settings", async ({
    chatDesktop,
    recorder,
  }) => {
    const { page } = chatDesktop;
    await expect(
      page.locator("[data-usage-notice]"),
      "ADR-0095 Slice 2: configured desktop with ENDURAGENT_NO_USAGE_PING=1 must not show a usage notice",
    ).toHaveCount(0);

    await openPage(page, "Settings");
    const section = page.locator("[data-settings-privacy]");
    const toggle = privacySwitch(page);
    await waitForPageOpened(recorder, "settings");
    await toggle.click();
    await expect(section).toHaveAttribute("data-state", "off");
    await expect(section).toContainText(
      "Off. The daily check-in is off too (ENDURAGENT_NO_USAGE_PING=1).",
    );
    await expect(section).not.toContainText("still sent");
    await expect(section).not.toContainText("a check-in with the app version");
    await expect(toggle).not.toBeChecked();

    const countAfterOff = recorder.requests.length;
    await openPage(page, "Calendar");
    await openPage(page, "Coach");
    await page.waitForTimeout(QUIET_MS);
    expect(
      recorder.requests.length,
      "ADR-0095 Slice 2: no usage events may be sent after turning sharing off with ENDURAGENT_NO_USAGE_PING=1",
    ).toBe(countAfterOff);
  });
});

for (const [variable, value] of [
  ["DO_NOT_TRACK", "1"],
  ["ENDURAGENT_TELEMETRY", "0"],
] as const) {
  setupTest.describe(`usage events with ${variable}=${value}`, () => {
    setupTest.use({ usageEnv: { [variable]: value } });

    setupTest(
      "hides the Setup card usage line, locks the Settings switch off and sends nothing",
      async ({ firstRunDesktop, recorder }) => {
        const { page } = firstRunDesktop;
        await expect(page.locator('[data-coach-card="setup"]')).toBeVisible();
        await expect(
          page.locator("[data-usage-notice]"),
          `ADR-0095 Slice 2: ${variable}=${value} must hide the Setup card usage line`,
        ).toHaveCount(0);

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

        await openPage(page, "Coach");
        await expect(page.locator("[data-usage-notice]")).toHaveCount(0);
        await expectNothingSent(page, recorder);
      },
    );
  });
}

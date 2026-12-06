import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { handleRequest } from "../../../../packages/core/tests/fixtures/usage-events-worker/worker.mjs";
import { relaunch } from "../helpers/calendar-app.js";
import {
  acceptHistoryWeek,
  activate,
  answers,
  coachPage,
  draftCard,
  launchFlow,
  pickFocus,
  skipLimits,
  startCreation,
  stepCard,
  TODAY,
} from "../helpers/plan-creation-flow.js";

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

const PLAN_EVENTS = new Set([
  "plan_creation_step_reached",
  "plan_creation_week_accepted",
  "plan_created",
]);

interface WorkerRecorder {
  readonly endpoint: string;
  readonly captured: Array<{
    readonly event: string;
    readonly properties: Record<string, unknown>;
  }>;
  readonly refused: number[];
  close(): Promise<void>;
}

async function startWorker(): Promise<WorkerRecorder> {
  const captured: WorkerRecorder["captured"] = [];
  const refused: number[] = [];
  const env = {
    POSTHOG_PROJECT_API_KEY: "fixture-capture-key",
    USAGE_EVENTS_RATE_LIMITER: { limit: async () => ({ success: true }) },
  };
  const capture = async (request: Request): Promise<Response> => {
    const body = JSON.parse(await request.text()) as {
      event: string;
      properties: Record<string, unknown>;
    };
    captured.push({ event: body.event, properties: body.properties });
    return new Response('{"status":1}', { status: 200 });
  };
  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      const headers = new Headers({ "cf-connecting-ip": "192.0.2.10" });
      const type = incoming.headers["content-type"];
      if (typeof type === "string") headers.set("content-type", type);
      const method = incoming.method ?? "GET";
      void handleRequest(
        new Request(`http://worker.test${incoming.url ?? "/"}`, {
          method,
          headers,
          ...(method === "POST" ? { body: Buffer.concat(chunks) } : {}),
        }),
        env,
        capture,
      ).then((response) => {
        if (response.status !== 202) refused.push(response.status);
        outgoing.writeHead(response.status).end();
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}/v1/events`,
    captured,
    refused,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function planEvents(worker: WorkerRecorder): string[] {
  return worker.captured
    .filter((entry) => PLAN_EVENTS.has(entry.event))
    .map((entry) => {
      const value = entry.properties.step ?? entry.properties.source;
      return value === undefined ? entry.event : `${entry.event} ${String(value)}`;
    })
    .sort();
}

async function shareUsageData(page: Page): Promise<void> {
  await coachPage(page).click();
  const notice = page.getByRole("region", { name: "Enduragent now sends anonymous usage data" });
  await notice.getByRole("button", { name: "OK", exact: true }).click();
  await expect(notice).toHaveCount(0);
}

test("counts each Plan creation step once per creation, the accepted week and only an activated Plan", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(240_000);
  const worker = await startWorker();
  const scenario = await launchFlow(
    playwright,
    testInfo,
    async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    },
    {
      ...Object.fromEntries(CI_VARIABLES.map((name) => [name, ""])),
      DO_NOT_TRACK: "",
      ENDURAGENT_TELEMETRY: "",
      ENDURAGENT_USAGE_EVENTS_ENDPOINT: worker.endpoint,
    },
  );
  try {
    const { backend } = scenario;
    await shareUsageData(scenario.page);
    await startCreation(scenario.page);
    await scenario.page.locator("[data-plan-creation-discard]").first().click();
    await scenario.page
      .getByRole("dialog")
      .getByRole("button", { name: "Discard creation" })
      .click();
    await expect(stepCard(scenario.page, "goal")).toHaveCount(0);

    await startCreation(scenario.page);
    await backend.seedUsualWeekHistory();
    await pickFocus(scenario.page, "Raise FTP");
    await expect(stepCard(scenario.page, "week")).toBeVisible();
    await acceptHistoryWeek(scenario.page);
    await skipLimits(scenario.page);
    await expect
      .poll(() => planEvents(worker), {
        message: "each step of each creation counts once, with the accepted week's source",
        timeout: 15_000,
      })
      .toEqual([
        "plan_creation_step_reached draft",
        "plan_creation_step_reached goal",
        "plan_creation_step_reached goal",
        "plan_creation_step_reached limits",
        "plan_creation_step_reached week",
        "plan_creation_week_accepted history",
      ]);

    await relaunch(playwright, scenario, TODAY);
    const page = scenario.page;
    await coachPage(page).click();
    await expect(draftCard(page), "the reopened app shows the unfinished Draft").toBeVisible();
    await answers(page)
      .locator('[data-parity="draft.answer.goal"]')
      .getByRole("button", { name: "Change", exact: true })
      .click();
    await pickFocus(page, "Endurance", "12 weeks");
    await expect(draftCard(page)).toContainText("12 weeks · Endurance");
    await answers(page)
      .locator('[data-parity="draft.answer.week"]')
      .getByRole("button", { name: "Change", exact: true })
      .click();
    const week = stepCard(page, "week");
    await week
      .getByRole("group", { name: "Hours a week" })
      .getByRole("button", { name: "More", exact: true })
      .click();
    await week.getByRole("button", { name: "Looks right", exact: true }).click();
    await expect(draftCard(page)).toBeVisible();

    await backend.landFtpChange(250);
    await activate(page);
    await expect(draftCard(page).locator('[data-parity="draft.changed"]')).toBeVisible();
    await page.waitForTimeout(1_500);
    expect(
      planEvents(worker),
      "Change goal, Change week and a changed Draft after a relaunch count no step again, and a changed Draft is no Plan",
    ).toEqual([
      "plan_creation_step_reached draft",
      "plan_creation_step_reached goal",
      "plan_creation_step_reached goal",
      "plan_creation_step_reached limits",
      "plan_creation_step_reached week",
      "plan_creation_week_accepted athlete",
      "plan_creation_week_accepted history",
    ]);

    await activate(page);
    await expect.poll(async () => (await backend.library()).active?.name).toBe("Endurance");
    await expect
      .poll(() => planEvents(worker).filter((event) => event === "plan_created"), {
        message: "an activated Plan counts once",
        timeout: 15_000,
      })
      .toEqual(["plan_created"]);
    expect(worker.refused, "the Worker accepts every event").toEqual([]);
  } finally {
    try {
      await scenario.finish();
    } finally {
      await worker.close();
    }
  }
});

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page } from "@playwright/test";
import { handleRequest } from "../../../../packages/core/tests/fixtures/usage-events-worker/worker.mjs";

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

export interface CapturedUsageEvent {
  readonly event: string;
  readonly properties: Record<string, unknown>;
}

export interface WorkerRecorder {
  readonly endpoint: string;
  readonly captured: CapturedUsageEvent[];
  readonly refused: number[];
  close(): Promise<void>;
}

export async function startWorker(): Promise<WorkerRecorder> {
  const captured: CapturedUsageEvent[] = [];
  const refused: number[] = [];
  const env = {
    POSTHOG_PROJECT_API_KEY: "fixture-capture-key",
    USAGE_EVENTS_RATE_LIMITER: { limit: async () => ({ success: true }) },
  };
  const capture = async (request: Request): Promise<Response> => {
    const body = JSON.parse(await request.text()) as CapturedUsageEvent;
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

export function usageEventsEnv(worker: WorkerRecorder): Readonly<Record<string, string>> {
  return {
    ...Object.fromEntries(CI_VARIABLES.map((name) => [name, ""])),
    DO_NOT_TRACK: "",
    ENDURAGENT_TELEMETRY: "",
    ENDURAGENT_USAGE_EVENTS_ENDPOINT: worker.endpoint,
  };
}

export async function shareUsageData(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
  const notice = page.getByRole("region", { name: "Enduragent now sends anonymous usage data" });
  await notice.getByRole("button", { name: "OK", exact: true }).click();
  await expect(notice).toHaveCount(0);
}

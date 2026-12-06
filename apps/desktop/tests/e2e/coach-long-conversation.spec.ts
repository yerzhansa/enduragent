import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import { desktopFixtureLaunchArgs } from "../helpers/desktop-fixture-launch-args.js";
import { recordScreencast } from "../helpers/screencast.js";

const require = createRequire(import.meta.url);
const desktopRoot = resolve(import.meta.dirname, "../..");
const repoRoot = resolve(desktopRoot, "../..");
const RIDE = join(repoRoot, "packages/kernel-node/tests/fixtures/ingest/fallback-cycling.gpx");
const DEEPSEEK_KEY = `sk-${"0".repeat(32)}`;
const TURNS = 120;
const FIRST_TURN_MS = Date.parse("1999-01-04T07:00:00.000Z");
const TURN_GAP_MS = 2 * 3_600_000;
const TURN_3_DETAIL = "an eleven-thirty-four cassette for the gravel event";
const QUESTION = "Back at the start, which cassette did I ask you about?";
const ANSWER = "You asked about an 11-34 cassette for the gravel event on 4 Jan.";
const EPISODE_PROMPT = "You write the durable record of one stretch";
const COMPACTION_WORDS = /earlier in this conversation|summar|compact|digest|context limit/iu;

interface ProviderRequest {
  readonly stream: boolean;
  readonly messages: readonly { readonly role: string; readonly content?: unknown }[];
  readonly body: string;
}

function turnLabel(index: number): string {
  return `TURN-${String(index + 1).padStart(3, "0")}`;
}

function athleteText(index: number): string {
  const detail = index === 2 ? `I want ${TURN_3_DETAIL}.` : "How should the next ride go?";
  return `${turnLabel(index)} ${detail} ${"Legs felt fine, sleep was normal. ".repeat(8)}`.trim();
}

function coachText(index: number): string {
  return `${turnLabel(index)} reply: keep it steady and easy. ${"Hold the endurance pace and fuel well. ".repeat(18)}`.trim();
}

function textOf(content: unknown): string {
  return typeof content === "string" ? content : JSON.stringify(content);
}

function episodeReply(prompt: string): string {
  const labels = [...prompt.matchAll(/TURN-\d{3}/gu)].map((match) => match[0]).sort();
  const turn3 = prompt.includes("TURN-003")
    ? " On 4 Jan 1999 the athlete asked which cassette to fit for the gravel event (TURN-003)."
    : "";
  return [
    "## Athlete Profile\n- None.",
    "## Training Status\n- None.",
    "## Coach Stance\n- Keep rides steady and easy.",
    `## Discussion Context\n- Covers ${labels[0]} to ${labels.at(-1)}.${turn3}`,
    "## Pending Questions\n- None.",
  ].join("\n");
}

class StubModelProvider {
  readonly requests: ProviderRequest[] = [];
  private readonly server: Server;

  constructor() {
    this.server = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        body += chunk;
      });
      request.on("end", () => {
        const parsed = JSON.parse(body === "" ? "{}" : body) as {
          readonly model?: string;
          readonly stream?: boolean;
          readonly messages?: ProviderRequest["messages"];
        };
        const messages = parsed.messages ?? [];
        this.requests.push({ stream: parsed.stream === true, messages, body });
        const model = parsed.model ?? "";
        if (parsed.stream !== true) {
          const content = body.includes(EPISODE_PROMPT) ? episodeReply(body) : "null";
          response.writeHead(200, { "content-type": "application/json" });
          response.end(
            JSON.stringify({
              id: "chatcmpl-synthetic",
              object: "chat.completion",
              created: 915_000_000,
              model,
              choices: [
                { index: 0, message: { role: "assistant", content }, finish_reason: "stop" },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
            }),
          );
          return;
        }
        const chunk = (delta: object, finishReason: string | null) =>
          `data: ${JSON.stringify({
            id: "chatcmpl-synthetic",
            object: "chat.completion.chunk",
            created: 915_000_000,
            model,
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          })}\n\n`;
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
        });
        const asked = textOf(messages.at(-1)?.content).includes(QUESTION);
        if (asked) {
          response.write(
            chunk(
              {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "call_search_1",
                    type: "function",
                    function: {
                      name: "conversation_search",
                      arguments: JSON.stringify({ query: "cassette gravel" }),
                    },
                  },
                ],
              },
              null,
            ),
          );
          response.write(chunk({}, "tool_calls"));
        } else {
          const searched = messages.some((message) => message.role === "tool");
          const reply = searched ? ANSWER : "Noted.";
          response.write(chunk({ role: "assistant", content: reply }, null));
          response.write(chunk({}, "stop"));
        }
        response.end("data: [DONE]\n\n");
      });
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((ready) => this.server.listen(0, "127.0.0.1", ready));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((closed) => this.server.close(() => closed()));
  }
}

function isolatedEnvironment(athleteHome: string, userData: string): Record<string, string> {
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  for (const key of [
    "ELECTRON_CLI_ARGS",
    "ELECTRON_RENDERER_URL",
    "ELECTRON_RUN_AS_NODE",
    "CLICOLOR_FORCE",
    "FORCE_COLOR",
    "NO_COLOR",
    "NODE_OPTIONS",
    "DEEPSEEK_API_KEY",
    "LLM_API_KEY",
    "LLM_PROVIDER",
    "LLM_MODEL",
    "LLM_BASE_URL",
  ]) {
    delete environment[key];
  }
  return {
    ...environment,
    ENDURAGENT_HOME: athleteHome,
    ENDURAGENT_DEVELOPMENT_USER_DATA: userData,
    ENDURAGENT_ACCEPTANCE_CREDENTIAL_BACKEND: "memory",
    ENDURAGENT_DISPOSABLE_SAFE_STORAGE_CONTEXT: "1",
    ENDURAGENT_ACCEPTANCE_HIDDEN: "1",
    ENDURAGENT_NO_USAGE_PING: "1",
    LANG: "en_US.UTF-8",
    TZ: "UTC",
  };
}

async function seedLongConversation(athleteHome: string): Promise<void> {
  const transcripts = join(athleteHome, "transcripts");
  await mkdir(transcripts, { recursive: true, mode: 0o700 });
  const lines = Array.from({ length: TURNS }, (_, index) =>
    JSON.stringify({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId: `turn-${String(index + 1).padStart(3, "0")}`,
      completedAt: new Date(FIRST_TURN_MS + index * TURN_GAP_MS).toISOString(),
      athleteText: athleteText(index),
      coachText: coachText(index),
    }),
  );
  const name = createHash("sha256").update("desktop").digest("hex");
  await writeFile(join(transcripts, `${name}.jsonl`), `${lines.join("\n")}\n`, { mode: 0o600 });
}

function episodeCount(athleteHome: string): number {
  const database = new DatabaseSync(join(athleteHome, "store", "store.db"), { readOnly: true });
  try {
    const row = database
      .prepare("SELECT count(*) AS count FROM coach_context_episode WHERE kind = 'summary'")
      .get() as { count: number };
    return row.count;
  } catch {
    return 0;
  } finally {
    database.close();
  }
}

interface Desktop {
  readonly page: Page;
  readonly athleteHome: string;
  readonly ride: string;
  readonly provider: StubModelProvider;
}

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright }, use, testInfo) => {
    const temporaryRoot = await realpath(process.platform === "darwin" ? "/tmp" : tmpdir());
    const scratch = await mkdtemp(join(temporaryRoot, "enduragent-long-chat-"));
    const athleteHome = join(scratch, "h");
    const userData = join(scratch, "u");
    await mkdir(join(athleteHome, "config"), { recursive: true, mode: 0o700 });
    await mkdir(userData, { recursive: true, mode: 0o700 });
    await seedLongConversation(athleteHome);
    const ride = join(scratch, "first-ride.gpx");
    await copyFile(RIDE, ride);
    const provider = new StubModelProvider();
    const providerUrl = await provider.start();
    await writeFile(
      join(athleteHome, "config", "config.yaml"),
      [
        "data_source: store",
        `data_dir: ${JSON.stringify(athleteHome)}`,
        "llm:",
        "  provider: deepseek",
        "  model: deepseek-v4-flash",
        "  api_key: ''",
        `  base_url: ${JSON.stringify(providerUrl)}`,
        "intervals:",
        "  api_key: ''",
        "  athlete_id: '0'",
        "session:",
        "  timezone: UTC",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    const messages: string[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ReturnType<ElectronApplication["process"]> | undefined;
    let stopScreencast: ((path: string) => Promise<void>) | undefined;
    try {
      application = await playwright._electron.launch({
        executablePath: require("electron") as string,
        args: [desktopRoot, ...desktopFixtureLaunchArgs(process.platform, process.env.CI)],
        cwd: desktopRoot,
        env: isolatedEnvironment(athleteHome, userData),
        colorScheme: "light",
        locale: "en-US",
        timezoneId: "UTC",
        timeout: 45_000,
      });
      applicationProcess = application.process();
      applicationProcess.stderr?.on("data", (chunk: Buffer) => messages.push(chunk.toString()));
      const page = await application.firstWindow({ timeout: 45_000 });
      page.on("console", (message) =>
        messages.push(`renderer ${message.type()}: ${message.text()}\n`),
      );
      await page.setViewportSize({ width: 1280, height: 820 });
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.context().route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      stopScreencast = await recordScreencast(page.context(), page, { testInfo });
      await use({ page, athleteHome, ride, provider });
    } finally {
      await stopScreencast?.(testInfo.outputPath("video.webm")).catch(() => undefined);
      await writeFile(
        testInfo.outputPath("provider-requests.json"),
        JSON.stringify(
          provider.requests.map((request) => ({
            stream: request.stream,
            messages: request.messages,
          })),
          null,
          2,
        ),
      ).catch(() => undefined);
      if (testInfo.status !== testInfo.expectedStatus) {
        await writeFile(testInfo.outputPath("desktop.log"), messages.join("\n")).catch(
          () => undefined,
        );
        await cp(join(athleteHome, "store"), testInfo.outputPath("store"), {
          recursive: true,
        }).catch(() => undefined);
      }
      await application?.close().catch(() => undefined);
      if (applicationProcess !== undefined && applicationProcess.exitCode === null) {
        applicationProcess.kill("SIGKILL");
      }
      await provider.stop();
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
});

async function dropRideFile(page: Page, path: string): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: [path], dragOperationsMask: 1 };
  try {
    for (const type of ["dragEnter", "dragOver", "drop"] as const) {
      await session.send("Input.dispatchDragEvent", { type, x: 400, y: 300, data });
    }
  } finally {
    await session.detach();
  }
}

async function send(page: Page, text: string): Promise<void> {
  const box = page.getByRole("combobox", { name: "Message your coach" });
  await box.click();
  await box.pressSequentially(text, { delay: 20 });
  await box.press("Enter");
}

test("the coach recalls turn 3 of a 120-turn conversation from an episode and search", async ({
  desktop,
}, testInfo) => {
  test.setTimeout(300_000);
  const { page, athleteHome, ride, provider } = desktop;
  const shell = page.locator("[data-shell]");
  const conversation = page.getByRole("log", { name: "Coach conversation" });
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await expect(shell).toHaveAttribute("data-shell", "gate", { timeout: 45_000 });
  await dropRideFile(page, ride);
  await page.locator('[data-setup-trigger="ai"]').click();
  await page.locator('[data-setup-menu="ai"] [data-lane="api-key"]').click();
  const panel = page.locator('[data-setup-panel="api-key"]');
  await expect(panel).toBeVisible();
  await page.locator("#onboarding-llm-provider").click();
  await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
  await page.locator('input[data-slot="deepseek"]').fill(DEEPSEEK_KEY);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator("[data-setup-readiness]")).toHaveText("2 of 2 required ready", {
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Start coaching", exact: true }).click();
  await expect(shell).toHaveAttribute("data-shell", "app");
  await expect(shell).toHaveAttribute("data-view", "chat");
  await expect(conversation.getByText(coachText(TURNS - 1).slice(0, 40))).toBeVisible({
    timeout: 30_000,
  });

  await expect
    .poll(() => episodeCount(athleteHome), {
      message: "the background job commits a summary episode",
      timeout: 60_000,
    })
    .toBeGreaterThan(0);
  await shot("01-long-conversation-after-background-compaction");

  await send(page, QUESTION);
  await expect(conversation.getByText(ANSWER)).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  await shot("02-coach-recalls-turn-3");

  const chats = provider.requests.filter((request) => request.stream);
  const asked = chats.find((request) =>
    textOf(request.messages.at(-1)?.content).includes(QUESTION),
  );
  expect(asked, "the provider received the athlete's question").toBeDefined();
  const earlier = asked!.messages.find((message) =>
    textOf(message.content).startsWith("[Earlier in this conversation]"),
  );
  expect(earlier, "the request carries the earlier-conversation message").toBeDefined();
  const episodes = textOf(earlier!.content).split("\n\n").slice(1);
  expect(episodes[0], "the oldest episode covers turn 3's range").toMatch(
    /^\[4 Jan – \d+ Jan 1999\]\n## Athlete Profile/u,
  );
  expect(episodes[0]).toContain("Covers TURN-001 to TURN-");
  expect(episodes[0]).toContain("(TURN-003)");
  expect(asked!.body, "turn 3 itself left the word-for-word tail").not.toContain(TURN_3_DETAIL);

  const followUp = chats.find((request) => request.messages.some((m) => m.role === "tool"));
  expect(followUp, "the provider received the search result").toBeDefined();
  const call = followUp!.messages.find(
    (message) => message.role === "assistant" && "tool_calls" in message,
  );
  expect(JSON.stringify(call)).toContain('"name":"conversation_search"');
  const result = followUp!.messages.find((message) => message.role === "tool");
  expect(textOf(result?.content)).toContain(TURN_3_DETAIL);

  await expect(conversation).not.toContainText(COMPACTION_WORDS);
  await expect(page.locator("body")).not.toContainText(COMPACTION_WORDS);
});

import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "./helpers/desktop-fixture.js";

const hasLoopback = await new Promise<boolean>((resolveAvailability) => {
  const server = createServer();
  server.once("error", () => resolveAvailability(false));
  server.listen({ host: "127.0.0.1", port: 0 }, () => {
    server.close(() => resolveAvailability(true));
  });
});

const token = "c".repeat(43);
const installedClaude = "/opt/homebrew/bin/claude";
const fixtures: RunningDesktopFixture[] = [];
const hostClaudeCliPath = process.env.CLAUDE_CLI_PATH;

const script: DesktopFixtureScript = {
  onRequest: () => [JSON.stringify({ schemaVersion: 1 })],
};

function launch(extraEnv?: Readonly<Record<string, string>>): Promise<RunningDesktopFixture> {
  return launchDesktopFixture({
    script,
    token,
    width: 1180,
    height: 840,
    colorScheme: "light",
    reducedMotion: true,
    ...(extraEnv === undefined ? {} : { extraEnv }),
  });
}

afterEach(async () => {
  if (hostClaudeCliPath === undefined) delete process.env.CLAUDE_CLI_PATH;
  else process.env.CLAUDE_CLI_PATH = hostClaudeCliPath;
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.close()));
});

describe.skipIf((process.platform !== "darwin" && process.platform !== "win32") || !hasLoopback)(
  "desktop fixture and Claude Code on the machine",
  () => {
    it("says why it refused when a test points Claude Code outside the test folders", async () => {
      await expect(launch({ CLAUDE_CLI_PATH: installedClaude })).rejects.toThrow(
        /Refusing to launch the app: it would run Claude Code from/u,
      );
    }, 90_000);

    it("launches when the machine exports its own CLAUDE_CLI_PATH", async () => {
      process.env.CLAUDE_CLI_PATH = installedClaude;

      const fixture = await launch();
      fixtures.push(fixture);

      expect(fixture.remoteDebuggingUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);
    }, 90_000);
  },
);

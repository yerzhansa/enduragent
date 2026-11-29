import { readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "@playwright/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createScreencastRecorder,
  recordScreencast,
  shouldEncodeScreencast,
  shouldRecordScreencast,
} from "./helpers/screencast.js";

const testsRoot = dirname(fileURLToPath(import.meta.url));
const screencastHelperPath = resolve(testsRoot, "helpers/screencast.ts");

function testFilesUnder(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) return testFilesUnder(path);
    return /\.(?:[cm]?ts|tsx|[cm]?js)$/u.test(entry.name) ? [path] : [];
  });
}

describe("E2E screencast recording policy", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("records locally without CI", () => {
    expect(shouldRecordScreencast({ retry: 0 }, {})).toBe(true);
    expect(shouldRecordScreencast(undefined, {})).toBe(true);
  });

  it("skips recording on CI first attempt", () => {
    expect(shouldRecordScreencast({ retry: 0 }, { CI: "macos" })).toBe(false);
    expect(shouldRecordScreencast(undefined, { CI: "macos" })).toBe(false);
  });

  it("records on CI retries", () => {
    expect(shouldRecordScreencast({ retry: 1 }, { CI: "macos" })).toBe(true);
  });

  it("records on CI first attempt when ENDURAGENT_E2E_VIDEO=1", () => {
    expect(shouldRecordScreencast({ retry: 0 }, { CI: "macos", ENDURAGENT_E2E_VIDEO: "1" })).toBe(
      true,
    );
  });

  it("skips encoding on passing CI retries while preserving failure and local videos", () => {
    expect(
      shouldEncodeScreencast(
        { retry: 1, status: "passed", expectedStatus: "passed" },
        { CI: "macos" },
      ),
    ).toBe(false);
    expect(
      shouldEncodeScreencast(
        { retry: 1, status: "failed", expectedStatus: "passed" },
        { CI: "macos" },
      ),
    ).toBe(true);
    expect(
      shouldEncodeScreencast(
        { retry: 1, status: "timedOut", expectedStatus: "passed" },
        { CI: "macos" },
      ),
    ).toBe(true);
    expect(shouldEncodeScreencast({ retry: 1 }, { CI: "macos" })).toBe(true);
    expect(
      shouldEncodeScreencast(
        { retry: 0, status: "passed", expectedStatus: "passed" },
        { CI: "macos", ENDURAGENT_E2E_VIDEO: "1" },
      ),
    ).toBe(true);
    expect(
      shouldEncodeScreencast({ retry: 0, status: "passed", expectedStatus: "passed" }, {}),
    ).toBe(true);
  });

  it("does not open a CDP session when CI first attempt skips recording", async () => {
    vi.stubEnv("CI", "macos");
    vi.stubEnv("ENDURAGENT_E2E_VIDEO", "");
    const newCDPSession = vi.fn(() => {
      throw new Error("newCDPSession should not be called when recording is disabled");
    });
    const context = { newCDPSession } as unknown as BrowserContext;
    const page = {} as Page;

    const stop = await recordScreencast(context, page, { testInfo: { retry: 0 } });
    await stop("/tmp/unused-video.webm");

    const recorder = createScreencastRecorder(context, { testInfo: { retry: 0 } });
    await recorder.add(page, "first-window");
    await recorder.stopAndWrite((fileName) => `/tmp/${fileName}`);

    expect(newCDPSession).not.toHaveBeenCalled();
  });

  it("keeps Page.startScreencast and ffmpeg-mac confined to helpers/screencast.ts", () => {
    const scanned = [
      ...testFilesUnder(resolve(testsRoot, "e2e")),
      ...testFilesUnder(resolve(testsRoot, "helpers")),
    ].filter((path) => path !== screencastHelperPath);

    const violations = scanned.flatMap((path) => {
      const content = readFileSync(path, "utf8");
      const matches = ["Page.startScreencast", "ffmpeg-mac"].filter((token) =>
        content.includes(token),
      );
      return matches.map((token) => `${relative(testsRoot, path)}: ${token}`);
    });

    expect(violations).toEqual([]);
  });
});

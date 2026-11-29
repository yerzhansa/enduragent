import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BrowserContext, Page, TestInfo } from "@playwright/test";

interface Frame {
  readonly data: Buffer;
  readonly at: number;
}

interface ScreencastClip {
  readonly name: string;
  readonly frames: readonly Frame[];
  stop(): Promise<void>;
}

export type ScreencastTestInfo = Pick<TestInfo, "retry"> &
  Partial<Pick<TestInfo, "status" | "expectedStatus">>;

export interface ScreencastOptions {
  readonly testInfo?: ScreencastTestInfo;
}

export interface ScreencastRecorder {
  add(page: Page, name: string): Promise<void>;
  stopAndWrite(
    outputPath: (fileName: string) => string,
    options?: { readonly timeoutMs?: number },
  ): Promise<void>;
}

export function shouldRecordScreencast(
  testInfo?: Pick<TestInfo, "retry">,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.ENDURAGENT_E2E_VIDEO === "1") return true;
  if (env.CI) return (testInfo?.retry ?? 0) > 0;
  return true;
}

export function shouldEncodeScreencast(
  testInfo?: ScreencastTestInfo,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.ENDURAGENT_E2E_VIDEO === "1") return true;
  if (!env.CI) return true;
  if (testInfo === undefined) return true;
  if (testInfo.status === undefined || testInfo.expectedStatus === undefined) return true;
  return testInfo.status !== testInfo.expectedStatus;
}

async function playwrightFfmpeg(): Promise<string | undefined> {
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  const folder = (await readdir(cache).catch(() => [] as string[])).find((entry) =>
    entry.startsWith("ffmpeg-"),
  );
  return folder === undefined ? undefined : join(cache, folder, "ffmpeg-mac");
}

async function encodeClips(clips: readonly (readonly Frame[])[], path: string): Promise<void> {
  const recorded = clips.filter((frames) => frames.length > 0);
  const ffmpeg = await playwrightFfmpeg();
  if (recorded.length === 0 || ffmpeg === undefined) return;
  const encoder = spawn(
    ffmpeg,
    ["-loglevel", "error", "-f", "image2pipe", "-framerate", "10", "-c:v", "mjpeg", "-i", "pipe:0"]
      .concat(["-vf", "scale=1180:820:force_original_aspect_ratio=decrease,pad=1180:820:-1:-1"])
      .concat(["-y", "-an", "-c:v", "vp8", "-b:v", "1M", "-deadline", "realtime", path]),
    { stdio: ["pipe", "ignore", "ignore"] },
  );
  const done = new Promise<void>((resolve) => {
    encoder.once("close", () => resolve());
    encoder.once("error", () => resolve());
  });
  for (const frames of recorded) {
    const first = frames[0];
    const last = frames.at(-1);
    if (first === undefined || last === undefined) continue;
    let shown = first;
    let index = 0;
    for (let at = first.at; at <= last.at + 1_000; at += 100) {
      while (index < frames.length && (frames[index]?.at ?? Infinity) <= at) {
        shown = frames[index] ?? shown;
        index += 1;
      }
      encoder.stdin.write(shown.data);
    }
  }
  encoder.stdin.end();
  await done;
}

async function startClip(
  context: BrowserContext,
  page: Page,
  name: string,
): Promise<ScreencastClip> {
  const session = await context.newCDPSession(page);
  const frames: Frame[] = [];
  session.on("Page.screencastFrame", (event) => {
    frames.push({ data: Buffer.from(event.data, "base64"), at: Date.now() });
    void session
      .send("Page.screencastFrameAck", { sessionId: event.sessionId })
      .catch(() => undefined);
  });
  await session.send("Page.startScreencast", { format: "jpeg", quality: 70 });
  return {
    name,
    frames,
    stop: async () => {
      await session.send("Page.stopScreencast").catch(() => undefined);
      await session.detach().catch(() => undefined);
    },
  };
}

async function bounded(work: Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function recordScreencast(
  context: BrowserContext,
  page: Page,
  options?: ScreencastOptions,
): Promise<(path: string) => Promise<void>> {
  if (!shouldRecordScreencast(options?.testInfo)) {
    return async () => undefined;
  }
  const clip = await startClip(context, page, "video");
  return async (path) => {
    await clip.stop();
    if (!shouldEncodeScreencast(options?.testInfo)) return;
    await encodeClips([clip.frames], path);
  };
}

export function createScreencastRecorder(
  context: BrowserContext,
  options?: ScreencastOptions,
): ScreencastRecorder {
  if (!shouldRecordScreencast(options?.testInfo)) {
    return {
      add: async () => undefined,
      stopAndWrite: async () => undefined,
    };
  }
  const clips: ScreencastClip[] = [];
  return {
    async add(page, name) {
      clips.push(await startClip(context, page, name));
    },
    async stopAndWrite(outputPath, stopOptions) {
      const timeoutMs = stopOptions?.timeoutMs ?? 5_000;
      await bounded(Promise.all(clips.map((clip) => clip.stop())), timeoutMs);
      if (!shouldEncodeScreencast(options?.testInfo)) return;
      for (const clip of clips) {
        await encodeClips([clip.frames], outputPath(`${clip.name}.webm`)).catch(() => undefined);
      }
      await encodeClips(
        clips.map((clip) => clip.frames),
        outputPath("video.webm"),
      ).catch(() => undefined);
    },
  };
}

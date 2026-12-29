import { performance } from "node:perf_hooks";
import { finished } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow } from "electron";
import {
  connectSecuritySmokeControlPipe,
  parseSecuritySmokeControlPipeArgument,
} from "./security-smoke-shutdown.js";
import {
  formatHresult,
  loadWindowsStoreBinding,
  type WindowsStoreAnswer,
  type WindowsStoreCall,
  type WindowsStoreCancel,
  type WindowsStoreLoad,
  type WindowsStoreUpdates,
} from "./windows-store-binding.js";

const ANSWER_TIMEOUT_MS = 30_000;
const PAUSE_SAMPLE_MS = 5;
const SETTLE_MS = 1_000;
const CANCEL_AFTER_MS = [20, 60, 180] as const;

export interface WindowsStoreProbeAnswer {
  readonly status: WindowsStoreAnswer<unknown>["status"] | "timed-out";
  readonly value?: unknown;
  readonly hresult?: string;
  readonly answerMs?: number;
  readonly longestPauseMs?: number;
}

export type WindowsStoreProbeReport =
  | {
      readonly binding: "not-available";
      readonly reason: Extract<WindowsStoreLoad, { status: "not-available" }>["reason"];
      readonly packageIdentity: boolean;
    }
  | {
      readonly binding: "available";
      readonly packageIdentity: boolean;
      readonly idlePauseMs: number;
      readonly canSilentlyDownload: WindowsStoreProbeAnswer;
      readonly updates: WindowsStoreProbeAnswer;
      readonly canceledUpdates: WindowsStoreProbeAnswer;
      readonly cancel?: WindowsStoreProbeAnswer;
      readonly wrongUpdates: WindowsStoreProbeAnswer;
      readonly registerRestart: WindowsStoreProbeAnswer;
      readonly restartFlags: WindowsStoreProbeAnswer;
      readonly unregisterRestart: WindowsStoreProbeAnswer;
    };

function describe<Value>(
  answer: WindowsStoreAnswer<Value>,
  value: (completed: Value) => unknown,
): WindowsStoreProbeAnswer {
  if (answer.status === "completed") return { status: "completed", value: value(answer.value) };
  if (answer.status === "failed") {
    return { status: "failed", hresult: formatHresult(answer.hresult) };
  }
  return { status: "canceled" };
}

function watchMainThreadPauses(): () => number {
  let previous = performance.now();
  let longest = 0;
  const sample = (): void => {
    const now = performance.now();
    longest = Math.max(longest, now - previous);
    previous = now;
  };
  const timer = setInterval(sample, PAUSE_SAMPLE_MS);
  return () => {
    clearInterval(timer);
    sample();
    return Math.round(longest);
  };
}

export async function probeWindowsStoreBinding(input: {
  readonly loaded: WindowsStoreLoad;
  readonly packageIdentity: boolean;
  readonly ownerWindow: Buffer;
  readonly answerTimeoutMs?: number;
  readonly settleMs?: number;
}): Promise<WindowsStoreProbeReport> {
  const { loaded, packageIdentity, ownerWindow } = input;
  if (loaded.status === "not-available") {
    return { binding: "not-available", reason: loaded.reason, packageIdentity };
  }
  const { store } = loaded;
  const ask = async <Value>(
    start: () => WindowsStoreCall<Value>,
    value: (completed: Value) => unknown,
  ): Promise<WindowsStoreProbeAnswer> => {
    const startedAt = performance.now();
    const longestPause = watchMainThreadPauses();
    const call = start();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<WindowsStoreProbeAnswer>((resolve) => {
      timer = setTimeout(() => {
        call.cancel();
        resolve({ status: "timed-out" });
      }, input.answerTimeoutMs ?? ANSWER_TIMEOUT_MS);
    });
    const answer = call.answer.then((given) => describe(given, value));
    try {
      const given = await Promise.race([answer, timeout]);
      return {
        ...given,
        answerMs: Math.round(performance.now() - startedAt),
        longestPauseMs: longestPause(),
      };
    } finally {
      clearTimeout(timer);
    }
  };
  const count = (updates: WindowsStoreUpdates): number => updates.packages.length;
  const cancelUpdatesAfter = async (delayMs: number) => {
    const canceled: { by?: WindowsStoreAnswer<WindowsStoreCancel> } = {};
    let timer: NodeJS.Timeout | undefined;
    const canceledUpdates = await ask(() => {
      const call = store.getUpdates(ownerWindow);
      timer = setTimeout(() => {
        canceled.by = call.cancel();
      }, delayMs);
      return call;
    }, count);
    clearTimeout(timer);
    return canceled.by === undefined
      ? { canceledUpdates }
      : { canceledUpdates, cancel: describe(canceled.by, (way) => way) };
  };
  const cancelUpdates = async () => {
    const [first, ...later] = CANCEL_AFTER_MS;
    let attempt = await cancelUpdatesAfter(first);
    for (const delayMs of later) {
      if (attempt.cancel?.value !== "ended-without-windows") break;
      attempt = await cancelUpdatesAfter(delayMs);
    }
    return attempt;
  };
  const nothing = (): null => null;
  const idlePause = watchMainThreadPauses();
  await delay(input.settleMs ?? SETTLE_MS);
  return {
    binding: "available",
    packageIdentity,
    idlePauseMs: idlePause(),
    canSilentlyDownload: await ask(
      () => store.canSilentlyDownload(ownerWindow),
      (allowed) => allowed,
    ),
    updates: await ask(() => store.getUpdates(ownerWindow), count),
    ...(await cancelUpdates()),
    wrongUpdates: await ask(
      () => store.trySilentDownload(ownerWindow, { packages: [], handle: undefined }),
      (outcome) => outcome.overallState,
    ),
    registerRestart: describe(store.registerRestart('--probe "two words"'), nothing),
    restartFlags: describe(store.getRestartFlags(), (flags) => flags),
    unregisterRestart: describe(store.unregisterRestart(), nothing),
  };
}

export async function runWindowsStoreBindingProbe(): Promise<void> {
  const pipe = await connectSecuritySmokeControlPipe(
    parseSecuritySmokeControlPipeArgument(process.argv),
  );
  await app.whenReady();
  const window = new BrowserWindow({ show: false });
  const report = await probeWindowsStoreBinding({
    loaded: loadWindowsStoreBinding({
      platform: process.platform,
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      applicationPath: app.getAppPath(),
    }),
    packageIdentity: process.windowsStore === true,
    ownerWindow: window.getNativeWindowHandle(),
  });
  pipe.end(JSON.stringify(report));
  await finished(pipe, { readable: false });
  app.exit(0);
}

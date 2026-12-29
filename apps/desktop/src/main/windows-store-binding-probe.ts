import { performance } from "node:perf_hooks";
import { app, BrowserWindow } from "electron";
import {
  formatHresult,
  loadWindowsStoreBinding,
  type WindowsStoreAnswer,
  type WindowsStoreCall,
  type WindowsStoreLoad,
} from "./windows-store-binding.js";

export const WINDOWS_STORE_BINDING_PROBE_ARGUMENT = "--desktop-windows-store-binding-probe";
const PROBE_PREFIX = "ENDURAGENT_WINDOWS_STORE_BINDING_PROBE";
const ANSWER_TIMEOUT_MS = 30_000;

export interface WindowsStoreProbeAnswer {
  readonly status: WindowsStoreAnswer<unknown>["status"] | "timed-out";
  readonly value?: unknown;
  readonly hresult?: string;
  readonly startMs?: number;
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
      readonly canSilentlyDownload: WindowsStoreProbeAnswer;
      readonly updates: WindowsStoreProbeAnswer;
      readonly canceledUpdates: WindowsStoreProbeAnswer;
      readonly registerRestart: WindowsStoreProbeAnswer;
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

/** Asks the module only questions. It never downloads or installs. */
export async function probeWindowsStoreBinding(input: {
  readonly loaded: WindowsStoreLoad;
  readonly packageIdentity: boolean;
  readonly ownerWindow: Buffer;
  readonly answerTimeoutMs?: number;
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
    const call = start();
    const startMs = Math.round(performance.now() - startedAt);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<WindowsStoreProbeAnswer>((resolve) => {
      timer = setTimeout(() => {
        call.cancel();
        resolve({ status: "timed-out" });
      }, input.answerTimeoutMs ?? ANSWER_TIMEOUT_MS);
    });
    const answer = call.answer.then((given) => describe(given, value));
    try {
      return { ...(await Promise.race([answer, timeout])), startMs };
    } finally {
      clearTimeout(timer);
    }
  };
  const nothing = (): null => null;
  return {
    binding: "available",
    packageIdentity,
    canSilentlyDownload: await ask(
      () => store.canSilentlyDownload(ownerWindow),
      (allowed) => allowed,
    ),
    updates: await ask(
      () => store.getUpdates(ownerWindow),
      (updates) => updates.packages.length,
    ),
    canceledUpdates: await ask(
      () => {
        const call = store.getUpdates(ownerWindow);
        call.cancel();
        return call;
      },
      (updates) => updates.packages.length,
    ),
    registerRestart: describe(store.registerRestart('--probe "two words"'), nothing),
    unregisterRestart: describe(store.unregisterRestart(), nothing),
  };
}

export async function runWindowsStoreBindingProbe(): Promise<void> {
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
  await new Promise<void>((resolve, reject) => {
    process.stdout.write(`${PROBE_PREFIX} ${JSON.stringify(report)}\n`, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  app.exit(0);
}

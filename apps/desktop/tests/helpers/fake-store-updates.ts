import type { StoreClock } from "../../src/main/store-activity.js";
import type {
  StoreCall,
  StoreCallStyle,
  StoreList,
  StoreOutcome,
  StoreProgress,
  StoreUpdate,
  StoreUpdates,
} from "../../src/main/store-update-adapter.js";
import { createStoreUpdateController } from "../../src/main/store-update-controller.js";
import type { StoreUpdateMemory, StoreUpdateRecord } from "../../src/main/store-update-record.js";
import type {
  DesktopUpdateController,
  DesktopUpdateState,
} from "../../src/main/update-state-machine.js";

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

export const LISTED: StoreUpdate = { kind: "update", handle: { packages: [], handle: "first" } };
export const NEWER: StoreUpdate = {
  kind: "update",
  version: "0.19.0",
  handle: { packages: [], handle: "newer" },
};

export interface FakeStoreCall {
  readonly name: string;
  readonly update?: StoreUpdate;
  readonly gaveUp: readonly ("cancel" | "leave")[];
  answer(value: unknown): Promise<void>;
  reject(): Promise<void>;
  report(progress: Partial<StoreProgress>): void;
}

export async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

export function createFakeClock() {
  let now = 0;
  let order = 0;
  const timers = new Map<object, { readonly at: number; readonly order: number; run(): void }>();
  const clock: StoreClock = {
    now: () => now,
    setTimeout(callback, delayMs) {
      const handle = { unref: () => undefined };
      order += 1;
      timers.set(handle, { at: now + delayMs, order, run: callback });
      return handle;
    },
    clearTimeout: (handle) => void timers.delete(handle),
  };
  const advance = async (delayMs: number): Promise<void> => {
    const end = now + delayMs;
    for (;;) {
      const next = [...timers]
        .filter(([, timer]) => timer.at <= end)
        .toSorted(([, a], [, b]) => a.at - b.at || a.order - b.order)
        .at(0);
      if (next === undefined) break;
      const [handle, timer] = next;
      timers.delete(handle);
      now = timer.at;
      timer.run();
      await settle();
    }
    now = end;
    await settle();
  };
  return { clock, advance, waiting: () => timers.size };
}

export function createFakeStore() {
  const calls: FakeStoreCall[] = [];
  const throwing = new Set<string>();
  let registers = true;
  let registrations = 0;

  const start = <Value>(
    name: string,
    update?: StoreUpdate,
    onProgress?: (progress: StoreProgress) => void,
  ): StoreCall<Value> => {
    if (throwing.has(name)) throw new Error(`synthetic ${name} failure`);
    const gaveUp: ("cancel" | "leave")[] = [];
    const settlers: { resolve(value: Value): void; reject(error: Error): void }[] = [];
    const answer = new Promise<Value>((resolve, reject) => settlers.push({ resolve, reject }));
    calls.push({
      name,
      ...(update === undefined ? {} : { update }),
      gaveUp,
      async answer(value) {
        settlers.forEach((settler) => settler.resolve(value as Value));
        await settle();
      },
      async reject() {
        settlers.forEach((settler) => settler.reject(new Error("synthetic rejection")));
        await settle();
      },
      report(progress) {
        onProgress?.({
          packageName: "Synthetic.App",
          state: progress.step ?? "waiting",
          step: "waiting",
          downloadedBytes: 0,
          packageBytes: 0,
          packageProgress: 0,
          totalProgress: 0,
          ...progress,
        });
      },
    });
    return { answer, giveUp: (how) => void gaveUp.push(how) };
  };

  const store: StoreUpdates = {
    list: () => start<StoreList>("list"),
    silentAllowed: () => start<boolean | "failed">("silent-allowed"),
    download: (update: StoreUpdate, how: StoreCallStyle, onProgress) =>
      start<StoreOutcome>(`download-${how}`, update, onProgress),
    install: (update: StoreUpdate, how: StoreCallStyle) =>
      start<StoreOutcome>(`install-${how}`, update),
    registerRestart() {
      registrations += 1;
      return registers;
    },
  };

  return {
    store,
    names: () => calls.map((call) => call.name),
    count: (name: string) => calls.filter((call) => call.name === name).length,
    call(name: string): FakeStoreCall {
      const last = calls.at(-1);
      if (last?.name !== name) throw new Error(`expected ${name}, the last call is ${last?.name}`);
      return last;
    },
    registrations: () => registrations,
    refuseRegistration: () => void (registers = false),
    throwIn: (name: string) => void throwing.add(name),
    stopThrowing: () => throwing.clear(),
  };
}

export type FakeStore = ReturnType<typeof createFakeStore>;

export function createFakeRecord(first: StoreUpdateMemory = { downloaded: false }) {
  let kept = first;
  let writable = true;
  const record: StoreUpdateRecord = {
    read: () => kept,
    write(memory) {
      if (writable) kept = memory;
      return writable;
    },
  };
  return { record, kept: () => kept, breakWrites: () => void (writable = false) };
}

export type FakeRecord = ReturnType<typeof createFakeRecord>;

export interface StoreSubject {
  readonly controller: DesktopUpdateController;
  readonly fake: FakeStore;
  readonly disk: FakeRecord;
  readonly states: DesktopUpdateState[];
  readonly steps: string[];
  readonly logs: string[];
  readonly advance: (delayMs: number) => Promise<void>;
  readonly waiting: () => number;
  readonly download: () => DesktopUpdateState | undefined;
  readonly restart: () => DesktopUpdateState;
}

export function openStoreApp(
  options: {
    readonly disk?: FakeRecord;
    readonly requestQuit?: () => void;
    readonly showWindow?: () => void;
    readonly start?: boolean;
  } = {},
): StoreSubject {
  const fake = createFakeStore();
  const disk = options.disk ?? createFakeRecord();
  const { clock, advance, waiting } = createFakeClock();
  const steps: string[] = [];
  const logs: string[] = [];
  const states: DesktopUpdateState[] = [];
  const controller = createStoreUpdateController({
    store: fake.store,
    record: disk.record,
    clock,
    log: (message) => logs.push(message),
    showWindow() {
      steps.push(`show ${controller.state().status} ${disk.kept().install}`);
      options.showWindow?.();
    },
    requestQuit() {
      steps.push(`quit ${controller.state().status} ${disk.kept().install}`);
      options.requestQuit?.();
    },
  });
  controller.subscribe((state) => states.push(state));
  if (options.start !== false) void controller.start();
  return {
    controller,
    fake,
    disk,
    states,
    steps,
    logs,
    advance,
    waiting,
    download: () => controller.download?.(),
    restart: () => controller.restart(),
  };
}

export async function toAvailable(subject: StoreSubject): Promise<void> {
  await subject.advance(MINUTE);
  await subject.fake.call("list").answer(LISTED);
  await subject.fake.call("silent-allowed").answer(false);
}

export async function toSilentDownload(subject: StoreSubject): Promise<FakeStoreCall> {
  await subject.advance(MINUTE);
  await subject.fake.call("list").answer(LISTED);
  await subject.fake.call("silent-allowed").answer(true);
  return subject.fake.call("download-silent");
}

export async function toPermission(subject: StoreSubject): Promise<FakeStoreCall> {
  await toAvailable(subject);
  subject.download();
  await subject.fake.call("list").answer(LISTED);
  return subject.fake.call("download-window");
}

export async function toReady(subject: StoreSubject): Promise<void> {
  const download = await toSilentDownload(subject);
  await download.answer("done");
}

export async function clickRestart(
  subject: StoreSubject,
  allowed: boolean | "failed" = false,
  update: StoreUpdate = LISTED,
): Promise<void> {
  subject.restart();
  await subject.fake.call("list").answer(update);
  await subject.fake.call("silent-allowed").answer(allowed);
}

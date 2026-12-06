import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

const runAppSupervisedEnduragent = vi.hoisted(() => vi.fn(async () => ({ exitCode: 0 as const })));

vi.mock("@enduragent/coach/enduragent", () => ({ runAppSupervisedEnduragent }));

class ParentPort extends EventEmitter {
  postMessage(frame: { readonly type: string }): void {
    if (frame.type === "terminal") {
      queueMicrotask(() => this.emit("message", { data: { type: "terminal-ack" } }));
    }
  }
}

async function startDaemon(argv: readonly string[]): Promise<Record<string, string | undefined>> {
  vi.resetModules();
  runAppSupervisedEnduragent.mockClear();
  const port = new ParentPort();
  Object.defineProperty(process, "parentPort", { configurable: true, value: port });
  const originalArgv = process.argv;
  process.argv = [...originalArgv.slice(0, 2), ...argv];
  const exited = new Promise<number>((resolve) => {
    vi.spyOn(process, "exit").mockImplementation((code) => {
      resolve(Number(code));
      return undefined as never;
    });
  });
  port.once("newListener", () => {
    queueMicrotask(() =>
      port.emit("message", {
        data: { type: "start", homeRoot: "/enduragent-home", appVersion: "0.10.1" },
      }),
    );
  });
  try {
    await import("../src/utility/daemon.js");
    expect(await exited).toBe(0);
  } finally {
    process.argv = originalArgv;
    Reflect.deleteProperty(process, "parentPort");
  }
  const call = runAppSupervisedEnduragent.mock.calls[0] as unknown as
    | [{ readonly env: Record<string, string | undefined> }]
    | undefined;
  if (call === undefined) throw new Error("The daemon never started the coach");
  return call[0].env;
}

describe("the desktop daemon's first day of the week", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("hands the first day from its argument to the coach", async () => {
    const env = await startDaemon(["--enduragent-first-day=7"]);
    expect(env.ENDURAGENT_FIRST_DAY_OF_WEEK).toBe("7");
    expect(env.ENDURAGENT_HOME).toBe("/enduragent-home");
  });

  it("starts weeks on Monday when the argument is missing", async () => {
    const env = await startDaemon([]);
    expect(env.ENDURAGENT_FIRST_DAY_OF_WEEK).toBe("1");
  });
});

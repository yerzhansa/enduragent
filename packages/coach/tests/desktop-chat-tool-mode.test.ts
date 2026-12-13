import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelTransportRequest } from "@enduragent/engine";
import { createWorkoutCard } from "../src/desktop-chat/workout-card.js";
import { openOldDesktopHome } from "./helpers/old-desktop-homes.js";

const { calls } = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("@enduragent/core", async (original) => ({
  ...(await original<typeof import("@enduragent/core")>()),
  makeChatClient: () => {
    const refuse = (path: string): object =>
      new Proxy(() => undefined, {
        get: (_target, key) => (typeof key === "symbol" ? undefined : refuse(`${path}.${key}`)),
        apply: () => {
          calls.push(path);
          throw new Error("This test calls no calendar.");
        },
      });
    return refuse("intervals");
  },
}));

const DIRECT_WRITES = [
  "intervals_create_strength_workout",
  "intervals_create_workout",
  "intervals_delete_workout",
  "intervals_update_workout",
];
const WORKOUT = {
  date: "1998-03-05",
  workout: { name: "Easy ride", steps: [{ duration: 2_700, target: { type: "zone", zone: 2 } }] },
};

describe("the workout tools of each chat", () => {
  let home: Awaited<ReturnType<typeof openOldDesktopHome>> | undefined;
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal("fetch", () => {
      throw new Error("This test uses no network.");
    });
  });
  afterEach(async () => {
    await home?.close();
    home = undefined;
    vi.unstubAllGlobals();
  });

  const requestOf = async (chatId: string, newChat: string) => {
    const requests: ModelTransportRequest[] = [];
    home = await openOldDesktopHome("reply-running", newChat, {
      intervalsKey: "made-up-key",
      reply: async (request) => {
        requests.push(request);
        return "Ride easy.";
      },
    });
    await home.coach.engine.chat({ chatId, message: "Plan an easy ride for Thursday." });
    const [request] = requests;
    if (request === undefined) throw new Error("The Coach did not answer.");
    return request;
  };
  const directWritesOf = ({ options }: ModelTransportRequest) =>
    Object.keys(options.tools ?? {})
      .filter((name) => DIRECT_WRITES.includes(name))
      .sort();

  it("only `telegram:` chats can get direct tools with confirmation", () => {
    const { workoutToolPolicy } = createWorkoutCard(() => {
      throw new Error("The mode needs no open Chat.");
    }, "/no-data-folder").enginePorts;
    const modes = ["desktop", "telegram:1", "cli", "cli:1", "plan:1", "telegram", "Telegram:1", ""];
    expect(modes.map((chatId) => [chatId, workoutToolPolicy?.modeFor(chatId)])).toEqual([
      ["desktop", "review-card"],
      ["telegram:1", "direct-with-confirmation"],
      ["cli", "none"],
      ["cli:1", "none"],
      ["plan:1", "none"],
      ["telegram", "none"],
      ["Telegram:1", "none"],
      ["", "none"],
    ]);
  });

  it("no shipped app has a `cli` chat here: the npm apps do not contain this package, and it is not published", () => {
    const manifestOf = (folder: string) =>
      JSON.parse(readFileSync(new URL(`../../${folder}/package.json`, import.meta.url), "utf8"));
    expect(manifestOf("coach").private).toBe(true);
    expect(manifestOf("coach-cli").private).toBe(true);
    for (const folder of ["cycling-coach", "core", "sport-cycling", "engine"]) {
      const { dependencies, devDependencies } = manifestOf(folder);
      const names = Object.keys({ ...dependencies, ...devDependencies });
      expect(names).not.toContain("@enduragent/coach");
      expect(names).not.toContain("@enduragent/coach-cli");
    }
  });

  it.each(["desktop", "cli"])(
    "with the switch on, %s has no tool that writes at once",
    async (chatId) => {
      expect(directWritesOf(await requestOf(chatId, "1"))).toEqual([]);
    },
  );

  it("with the switch on, a Telegram chat keeps its tools, and a write waits for a confirmation", async () => {
    const request = await requestOf("telegram:1", "1");
    expect(directWritesOf(request)).toEqual(DIRECT_WRITES);
    await request.options.tools?.intervals_create_workout?.execute?.(WORKOUT, {
      toolCallId: "call-1",
      messages: [],
      experimental_context: request.options.context,
    });
    expect(home?.coach.confirmations.peek("telegram:1")?.summary).toContain("Easy ride");
    expect(calls).toEqual([]);
  });

  it("with the switch on, a Telegram chat keeps its Plan change tool of today (C-008)", async () => {
    const textOf = async (chatId: string, newChat: string) => {
      const { options } = await requestOf(chatId, newChat);
      await home?.close();
      return options.tools?.request_plan_change?.description;
    };
    const today = await textOf("telegram:1", "0");
    expect(today).toContain("Plan");
    expect(await textOf("telegram:1", "1")).toBe(today);
    expect(await textOf("desktop", "1")).not.toBe(today);
  });

  it.each(["desktop", "cli", "telegram:1"])(
    "with the switch off, %s has the tools of today",
    async (chatId) => {
      expect(directWritesOf(await requestOf(chatId, "0"))).toEqual(DIRECT_WRITES);
    },
  );
});

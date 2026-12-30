import { chmodSync, cpSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ChatState } from "@enduragent/coach-contract";
import type { Config } from "@enduragent/core";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createInvocationCoordinator } from "../../src/daemon/invocation-coordinator.js";
import type { DesktopChat } from "../../src/desktop-chat/wire.js";
import { homeAt, openCoach, type Reply } from "./record-old-desktop-home.js";

const FIXTURES = resolve(import.meta.dirname, "../fixtures/old-desktop-home");

export const OLD_DESKTOP_HOMES = [
  "waiting",
  "reply-running",
  "option-saved",
  "plan-check",
] as const;
export type OldDesktopHome = (typeof OLD_DESKTOP_HOMES)[number];

const noReply: Reply = async () => {
  throw new Error("This test starts no reply.");
};

function makePrivate(path: string): void {
  chmodSync(path, 0o700);
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) makePrivate(join(path, entry.name));
    else chmodSync(join(path, entry.name), 0o600);
  }
}

export function copyOldDesktopHome(name: OldDesktopHome) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "old-desktop-home-")));
  cpSync(join(FIXTURES, name), root, { recursive: true });
  makePrivate(root);
  return { home: homeAt(root), remove: () => rmSync(root, { recursive: true, force: true }) };
}

export async function firstState(chat: DesktopChat | undefined): Promise<ChatState> {
  if (chat === undefined) throw new Error("The new Chat is off.");
  let watch: ReturnType<DesktopChat["watch"]> | undefined;
  const state = await new Promise<ChatState>((resolveState) => {
    watch = chat.watch((event) => {
      if (event.kind === "state") resolveState(event.state);
      return true;
    });
  });
  watch?.end("closing");
  return state;
}

export async function openOldDesktopHome(
  name: OldDesktopHome,
  options: {
    readonly reply?: Reply;
    readonly backgroundJobs?: boolean;
    readonly intervalsKey?: string;
    readonly llm?: Config["llm"];
    readonly athleteData?: NonNullable<Parameters<typeof openCoach>[2]>["athleteData"];
    readonly prepare?: (home: AthleteHome) => void;
    readonly sendsRealRequests?: boolean;
  } = {},
) {
  const { home, remove } = copyOldDesktopHome(name);
  options.prepare?.(home);
  const coach = await openCoach(home, options.reply ?? noReply, {
    now: () => Date.parse("1998-03-03T10:30:00.000Z"),
    backgroundJobs: options.backgroundJobs ?? false,
    intervalsKey: options.intervalsKey ?? "",
    ...(options.llm === undefined ? {} : { llm: options.llm }),
    ...(options.athleteData === undefined ? {} : { athleteData: options.athleteData }),
    sendsRealRequests: options.sendsRealRequests ?? false,
  });
  const invocations = createInvocationCoordinator();
  const chat = coach.desktopChat?.({ invocations, recorded: (target) => target });
  let quitting: Promise<void> | undefined;
  const quit = (): Promise<void> => {
    chat?.close();
    return (quitting ??= coach.shut());
  };
  return {
    coach,
    chat,
    home,
    invocations,
    quit,
    async close() {
      await quit();
      remove();
    },
  };
}

export async function recordedDays(name: OldDesktopHome) {
  const { home, remove } = copyOldDesktopHome(name);
  const store = openSqliteStorage(join(home.storeDir, "store.db"));
  const rows = await store.all(
    "SELECT seq, local_day, occurred_at_ms FROM coach_timeline_entry ORDER BY seq",
    [],
  );
  await store.close();
  remove();
  return rows.map((row) => ({
    localDay: String(row.local_day),
    occurredAt: new Date(Number(row.occurred_at_ms)).toISOString(),
  }));
}

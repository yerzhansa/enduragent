import { execFile } from "node:child_process";
import { mkdir, mkdtemp, open, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config, ReferenceRuntime } from "@enduragent/core";
import type { OperationProgressEvent } from "@enduragent/coach-contract";
import { createChatAttachmentRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { createManagedChatAttachmentStore } from "@enduragent/kernel-node/chat-attachments";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createManagedChatAttachmentOperations } from "../src/attachment-operations.js";
import { createCoachOperations } from "../src/operations.js";
import type { CoachStoreWriterContext } from "../src/runtime.js";
import { createStoreRuntime } from "../src/store-runtime.js";

const execFileAsync = promisify(execFile);
const RIDE = new URL(
  "../../kernel-node/tests/fixtures/ingest/fallback-cycling.gpx",
  import.meta.url,
);
const QUESTION = "Can I ride tomorrow?";

const config: Config = {
  dataSource: "store",
  llm: { provider: "openai-codex", model: "synthetic", apiKey: "" },
  intervals: { apiKey: "", athleteId: "0" },
  telegram: { botToken: "" },
  session: {
    historyTokenBudgetRatio: 0.3,
    idleMinutes: 0,
    dailyResetHour: 4,
    resetArchiveRetentionDays: 0,
    timezone: "UTC",
  },
  contextWindowTokens: 1000,
  dataDir: "unused",
};

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function importingCoach() {
  const root = await mkdtemp(join(await realpath(tmpdir()), "import-store-lane-"));
  roots.push(root);
  const home: AthleteHome = {
    root,
    storeDir: join(root, "store"),
    archiveDir: join(root, "archive"),
    configDir: join(root, "config"),
  };
  await mkdir(home.storeDir, { recursive: true });
  const store = openSqliteStorage(join(home.storeDir, "store.db"));
  await runMigrations(store, MIGRATIONS);
  const context: CoachStoreWriterContext = {
    home,
    store,
    listener: {} as CoachStoreWriterContext["listener"],
  };
  const runtime = createStoreRuntime({
    env: {},
    config,
    home,
    reference: { scheduler: { stop: vi.fn() }, services: {} } as unknown as ReferenceRuntime,
  });
  const intervalsCredentials = { read: vi.fn(async () => ({ apiKey: "", athleteId: "0" })) };
  const operations = createCoachOperations({
    home,
    context,
    runtime,
    intervalsCredentials,
    historyNewestDate: () => "1998-07-18",
    calendarTimeZone: () => "UTC",
    applyRuntimeConfig: async () => {},
  });
  const attachmentDir = join(root, "attachments");
  await mkdir(attachmentDir, { mode: 0o700 });
  const repository = createChatAttachmentRepository(store);
  const attachments = createManagedChatAttachmentOperations({
    repository,
    objects: createManagedChatAttachmentStore({
      archiveDir: attachmentDir,
      kindByteLimits: {
        document: 26_214_400,
        activity: 104_857_600,
        workout: 5_242_880,
        image: 20_971_520,
      },
      now: () => 100,
    }),
    runExclusive: (work) => runtime.runExclusive(work),
    now: () => 100,
  });
  return {
    root,
    operations,
    attachments,
    repository,
    intervalsCredentials,
    async close() {
      await runtime.close();
      await store.close();
    },
  };
}

async function slowRideFile(root: string) {
  const path = join(root, "long-ride.gpx");
  await execFileAsync("mkfifo", [path]);
  const writer = await open(path, "r+");
  let arriving = true;
  return {
    path,
    async finishArriving() {
      if (!arriving) return;
      arriving = false;
      const bytes = await readFile(RIDE);
      const arrived = join(root, "arrived.gpx");
      await writeFile(arrived, bytes);
      await rename(arrived, path);
      await writer.write(bytes);
      await writer.close();
    },
  };
}

function importStarted(): {
  readonly onEvent: (event: OperationProgressEvent) => void;
  readonly started: Promise<void>;
} {
  let resolve!: () => void;
  const started = new Promise<void>((done) => {
    resolve = done;
  });
  return {
    onEvent: (event) => {
      if (event.phase === "started") resolve();
    },
    started,
  };
}

async function answersWithin<T extends readonly unknown[]>(
  ms: number,
  calls: { readonly [K in keyof T]: Promise<T[K]> },
): Promise<{ -readonly [K in keyof T]: T[K] | "still waiting" }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"still waiting">((resolve) => {
    timer = setTimeout(() => resolve("still waiting"), ms);
  });
  try {
    return (await Promise.all(calls.map((call) => Promise.race([call, deadline])))) as {
      -readonly [K in keyof T]: T[K] | "still waiting";
    };
  } finally {
    clearTimeout(timer);
  }
}

describe.skipIf(process.platform === "win32")("store work while ride files import", () => {
  it("saves the chat draft and answers settings reads while the import still reads its files", async () => {
    const coach = await importingCoach();
    const ride = await slowRideFile(coach.root);
    try {
      const progress = importStarted();
      let importFinished = false;
      const importing = coach.operations
        .importFiles({ paths: [ride.path] }, progress.onEvent)
        .finally(() => {
          importFinished = true;
        });
      await progress.started;

      const [draftSave, language, setup] = await answersWithin(2_000, [
        coach.attachments.saveDraftText("desktop", QUESTION).then(() => "saved"),
        coach.operations.getLanguagePreference!({}),
        coach.operations.getSetupStatus!({}),
      ]);
      const duringImport = { draftSave, language, setup, importFinished };
      await ride.finishArriving();
      const imported = await importing;

      expect({
        duringImport,
        files: imported.files,
        publication: imported.publication.status,
        draft: (await coach.repository.readDraft("desktop"))?.text,
      }).toEqual({
        duringImport: {
          draftSave: "saved",
          language: { value: null },
          setup: { schemaVersion: 1, durableTrainingData: false },
          importFinished: false,
        },
        files: { total: 1, imported: 1, quarantined: 0 },
        publication: "available",
        draft: QUESTION,
      });
    } finally {
      await ride.finishArriving();
      await coach.close();
    }
  });

  it("keeps a sync and a second ride import waiting until the import has written its rides", async () => {
    const coach = await importingCoach();
    const ride = await slowRideFile(coach.root);
    try {
      const trace: string[] = [];
      const progress = importStarted();
      const first = coach.operations
        .importFiles({ paths: [ride.path] }, progress.onEvent)
        .then((result) => trace.push(`first import: ${result.files.imported} imported`));
      await progress.started;
      const second = coach.operations
        .importFiles({ paths: [fileURLToPath(RIDE)] })
        .then((result) => trace.push(`second import: ${result.files.imported} imported`));
      const sync = coach.operations
        .sync({})
        .then((result) => trace.push(`sync: ${result.backfill}`));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const beforeFirstFinished = [...trace];
      const syncReadCredentials = coach.intervalsCredentials.read.mock.calls.length;

      await ride.finishArriving();
      await Promise.all([first, second, sync]);

      expect({ beforeFirstFinished, syncReadCredentials, trace }).toEqual({
        beforeFirstFinished: [],
        syncReadCredentials: 0,
        trace: [
          "first import: 1 imported",
          "second import: 1 imported",
          "sync: skipped-no-credential",
        ],
      });
    } finally {
      await ride.finishArriving();
      await coach.close();
    }
  });
});

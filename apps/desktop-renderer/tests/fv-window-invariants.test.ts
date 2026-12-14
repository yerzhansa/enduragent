// Window-side rules, checked on the REAL code with fast-check.
// I-R1 keepRows gives every shown row its own React key, in every frame.
// I-R4 a key shown for one turn is never later shown for another turn.
// I-R2 every batch of ride files that the controller accepts is imported exactly once.
// I-R3 every batch's result is in the next status line the window draws: batches that run back to
//      back add up in one line, and a batch whose result is unknown shows the unconfirmed line.
import fc from "fast-check";
import type {
  ChatState,
  CoachOperationProgressNotificationEnvelope,
  ImportFilesRpcResult,
} from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { chatRows, keepRows, rowSource, type ChatRow } from "../src/coach-chat/rows";
import { EMPTY_CHAT, type ChatSurface } from "../src/coach-chat/state";
import { createRideImportController, type RideImportState } from "../src/ride-import";

const RUNS = Number(process.env.FV_RUNS ?? 1000);

const TURNS = ["A", "B", "C"];
const MESSAGES = ["m1", "m2", "m3"];
const reply = (kind: "reply" | "stopped", turn: string, links: readonly string[]): ChatRow => ({
  kind,
  key: `turn:${turn}`,
  item: null,
  links: links.map((m) => `message:${m}`),
});
const entry = (turn: string): ChatRow =>
  ({ kind: "entry", key: `turn:${turn}`, item: { entry: { kind: "turn" } } }) as unknown as ChatRow;
const waiting = (m: string): ChatRow => ({ kind: "waiting", key: `message:${m}`, links: [] });

// One frame as chatRows builds it: each turn at most once (entry, reply or stopped), at most one
// waiting row, and no waiting row while a reply runs or waits for Retry (state.ts
// waitingMessages). A message belongs to one turn only (I-Q3).
const owners = fc.array(fc.option(fc.constantFrom(...TURNS), { nil: undefined }), {
  minLength: MESSAGES.length,
  maxLength: MESSAGES.length,
});
const frameOf = (owner: readonly (string | undefined)[]) =>
  fc
    .record({
      turns: fc.array(
        fc.record({
          turn: fc.constantFrom(...TURNS),
          kind: fc.constantFrom("entry", "reply", "stopped"),
        }),
        { maxLength: 3 },
      ),
      waiting: fc.option(fc.constantFrom(...MESSAGES), { nil: undefined }),
    })
    .map(({ turns, waiting: head }) => {
      const seen = new Set<string>();
      const rows: ChatRow[] = [];
      for (const { turn, kind } of turns) {
        if (seen.has(turn)) continue;
        seen.add(turn);
        const links = MESSAGES.filter((_, n) => owner[n] === turn);
        rows.push(kind === "entry" ? entry(turn) : reply(kind, turn, links));
      }
      const busy = rows.some(({ kind }) => kind === "reply" || kind === "stopped");
      if (head !== undefined && !busy) rows.push(waiting(head));
      return rows;
    });
const frames = owners.chain((owner) => fc.array(frameOf(owner), { minLength: 1, maxLength: 6 }));

describe("fv: I-R1 row keys", () => {
  it("keys stay unique across any sequence of frames", () => {
    fc.assert(
      fc.property(frames, (sequence) => {
        let names: ReadonlyMap<string, string> = new Map();
        for (const rows of sequence) {
          const shown = keepRows(rows, names);
          expect(new Set(shown.keys).size).toBe(shown.keys.length);
          names = shown.names;
        }
      }),
      {
        numRuns: RUNS,
        // F-1: a reply stops, Retry shows no waiting row for a while, then it comes back.
        examples: [
          [
            [
              [waiting("m1")],
              [reply("stopped", "B", ["m1"])],
              [entry("B")],
              [entry("B"), waiting("m1")],
            ],
          ],
        ],
      },
    );
  });

  // Rows the frame rules above never make (for example a Coach Question entry linked into a
  // reply) must not share a key either.
  it("keys stay unique for any rows with their own names", () => {
    const names = ["turn:A", "turn:B", "message:m1", "message:m2", "entry:1"];
    const frame = fc
      .uniqueArray(fc.constantFrom(...names), { maxLength: names.length })
      .chain((own) =>
        fc.tuple(
          ...own.map((key) =>
            fc
              .subarray(names.filter((name) => name !== key))
              .map((links): ChatRow => ({ kind: "reply", key, item: null, links })),
          ),
        ),
      );
    fc.assert(
      fc.property(fc.array(frame, { minLength: 1, maxLength: 6 }), (sequence) => {
        let before: ReadonlyMap<string, string> = new Map();
        for (const rows of sequence) {
          const shown = keepRows(rows, before);
          expect(new Set(shown.keys).size).toBe(shown.keys.length);
          before = shown.names;
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe("fv: I-R4 a row key never moves to another turn", () => {
  it("a key shown for turn X is never later shown for turn Y", () => {
    fc.assert(
      fc.property(frames, (sequence) => {
        let names: ReadonlyMap<string, string> = new Map();
        const owner = new Map<string, string>();
        for (const rows of sequence) {
          const shown = keepRows(rows, names);
          shown.rows.forEach((row, n) => {
            if (!row.key.startsWith("turn:")) return;
            const key = shown.keys[n] ?? "";
            expect({ key, turn: owner.get(key) ?? row.key }).toEqual({ key, turn: row.key });
            owner.set(key, row.key);
          });
          names = shown.names;
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe("fv: I-R1 on the real row path (F-1)", () => {
  const day = "1998-03-03";
  const m2 = { messageId: "m2", text: "Two", attachments: [] };
  const turnB = {
    seq: 2,
    localDay: day,
    entry: {
      kind: "turn",
      turnId: "B",
      athleteText: "Two",
      coachText: "Half an answ",
      completedAt: "1998-03-03T10:00:00.000Z",
      delivery: "interrupted",
    },
  } as unknown as ChatState["items"][number];
  const base = {
    items: [],
    reachedStart: true,
    today: day,
    workout: null,
    plan: null,
    planPlaces: [],
    reply: null,
    stopped: null,
    waiting: [],
    sending: { kind: "ready", capReachedUsd: null },
    composer: null,
  } as unknown as ChatState;
  const surface = (state: Partial<ChatState>): ChatSurface => ({
    ...EMPTY_CHAT,
    link: "open",
    state: { ...base, ...state },
  });
  const waitingM2 = [
    { kind: "message", submissionId: "m2", text: "Two", attachments: [], answersQuestionId: null },
  ] as ChatState["waiting"];

  it("Retry under the daily limit, then the limit opens: one row for m2, with its old key", () => {
    const frames: ChatSurface[] = [
      surface({ waiting: waitingM2 }),
      surface({
        items: [turnB],
        stopped: { turnId: "B", messages: [m2], text: "", reason: "stopped" },
      }),
      surface({
        items: [turnB],
        waiting: waitingM2,
        sending: { kind: "spend-cap", capUsd: 2, opensAt: "1998-03-04T00:00:00.000Z" },
      }),
      surface({ items: [turnB], waiting: waitingM2 }),
    ];
    let names: ReadonlyMap<string, string> = new Map();
    const shown = frames.map((chat) => {
      const source = rowSource(chat);
      const result = keepRows(source === null ? [] : chatRows(source, 1, []), names);
      names = result.names;
      return result.rows.map((row, n) => `${row.kind}=${result.keys[n]}`);
    });
    expect(shown.at(-1)).toEqual(["week=week:today", "day=day:today", "waiting=message:m2"]);
  });
});

describe("fv: I-R2 and I-R3 held ride imports", () => {
  type Answer = "imported" | "unavailable" | "nothing" | "error";
  const result = (
    imported: number,
    publication: "available" | "retryable-failure" = "available",
  ): ImportFilesRpcResult => ({
    schemaVersion: 2,
    files: { total: 1, imported, quarantined: 1 - imported },
    changes: {
      rawFilesInserted: imported,
      sourceRecordsInserted: imported,
      sourceRecordsUpdated: 0,
      relinkedSourceRecords: 0,
    },
    publication: { scope: "activities-and-streams", status: publication },
  });
  const answered = (given: Exclude<Answer, "error">): ImportFilesRpcResult =>
    given === "nothing"
      ? result(0)
      : result(1, given === "imported" ? "available" : "retryable-failure");
  // What the status line must say for batches that finished between two drawn lines.
  const expectedLine = (batches: readonly Answer[]) => {
    if (batches.includes("error")) return { status: "failed", result: null };
    const imported = batches.filter((given) => given !== "nothing");
    const last = imported.at(-1);
    return last === undefined
      ? { status: "failed", imported: 0, setAside: batches.length }
      : {
          status: "succeeded",
          imported: imported.length,
          setAside: batches.length - imported.length,
          publication: last === "imported" ? "available" : "retryable-failure",
        };
  };
  const shownLine = (state: RideImportState) => {
    if (state.result === null) return { status: state.status, result: null };
    const { files, publication } = state.result;
    return {
      status: state.status,
      imported: files.imported,
      setAside: files.quarantined,
      ...(state.status === "succeeded" ? { publication: publication.status } : {}),
    };
  };
  type Step =
    | { readonly kind: "drop"; readonly via: "importPaths" | "holdPaths" }
    | { readonly kind: "choose" }
    | { readonly kind: "drain" };
  const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({
      kind: fc.constant("drop" as const),
      via: fc.constantFrom("importPaths" as const, "holdPaths" as const),
    }),
    fc.constant({ kind: "choose" as const }),
    fc.constant({ kind: "drain" as const }),
  );
  const answer = fc.constantFrom<Answer>("imported", "unavailable", "nothing", "error");

  it("every accepted batch is imported once, and every batch's result is shown", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.scheduler(),
        fc.array(step, { minLength: 1, maxLength: 8 }),
        fc.array(answer, { minLength: 8, maxLength: 8 }),
        fc.boolean(),
        async (s, steps, answers, drainsOnEveryChange) => {
          const imported: string[] = [];
          // What the window draws: the state between two outside events.
          const drawn: RideImportState[] = [];
          const finished: { readonly at: number; readonly given: Answer }[] = [];
          const imports = createRideImportController({
            chooseImportFiles: () => s.schedule(Promise.resolve([]), "chooser closed"),
            importFiles: (
              paths: readonly string[],
              _progress: (event: CoachOperationProgressNotificationEnvelope) => void,
            ) => {
              const given = answers[imported.length] ?? "imported";
              imported.push(paths.join(","));
              return s.schedule(Promise.resolve(`import ${paths.join(",")}`)).then(() => {
                finished.push({ at: drawn.length, given });
                if (given === "error") throw new Error("offline");
                return answered(given);
              });
            },
          });
          // onboarding/controller.ts calls importHeld on every change it publishes.
          if (drainsOnEveryChange) imports.subscribe(() => void imports.importHeld());
          const draw = () => drawn.push(imports.state());
          const accepted: string[] = [];
          const pending: Promise<unknown>[] = [];
          steps.forEach((current, index) => {
            const paths = [`/synthetic/${index}.fit`];
            s.schedule(Promise.resolve(`step ${index}`)).then(() => {
              if (current.kind === "drain") {
                pending.push(imports.importHeld());
              } else if (current.kind === "choose") {
                pending.push(imports.chooseAndImport("resident"));
              } else if (current.via === "holdPaths") {
                imports.holdPaths("onboarding", paths);
                accepted.push(paths.join(","));
              } else {
                accepted.push(paths.join(","));
                pending.push(imports.importPaths("resident", paths));
              }
            });
          });
          const settle = async () => {
            for (let round = 0; round < 200; round += 1) {
              await new Promise((resolve) => setTimeout(resolve, 0));
              draw();
              if (s.count() === 0) return;
              await s.waitOne();
            }
          };
          await settle();
          // The onboarding controller calls importHeld when setup unlocks; do the same at the end.
          pending.push(imports.importHeld());
          await settle();
          await Promise.allSettled(pending);
          draw();
          // I-R2. Order is not promised: a drop while importHeld waits one microtask can go first.
          expect([...imported].sort()).toEqual([...accepted].sort());
          expect(imports.isBusy()).toBe(false);
          // I-R3: group each finished batch with the first result line drawn after it.
          const lines = new Map<number, Answer[]>();
          for (const { at, given } of finished) {
            const line = drawn.findIndex(
              (state, index) =>
                index >= at && (state.status === "succeeded" || state.status === "failed"),
            );
            expect(line, "a finished batch's result is drawn").toBeGreaterThanOrEqual(0);
            lines.set(line, [...(lines.get(line) ?? []), given]);
          }
          for (const [line, batches] of lines) {
            expect({ batches, shown: shownLine(drawn[line]!) }).toEqual({
              batches,
              shown: expectedLine(batches),
            });
          }
          // An unknown result never hides behind a later batch, and that batch's rides still import.
          expect(imports.importedFileCount()).toBe(
            finished.filter(({ given }) => given === "imported" || given === "unavailable").length,
          );
        },
      ),
      { numRuns: Math.min(RUNS, 500) },
    );
  }, 300_000);

  // F-2: A ends while B is held, then B imports. One line must show both results.
  const afterHeld = async (
    answerA: () => Promise<ImportFilesRpcResult>,
    resultB: ImportFilesRpcResult,
  ) => {
    const calls: string[] = [];
    const imports = createRideImportController({
      chooseImportFiles: async () => [],
      importFiles: (paths: readonly string[]) => {
        calls.push(paths.join(","));
        return calls.length === 1 ? answerA() : Promise.resolve(resultB);
      },
    });
    const seen: RideImportState[] = [];
    imports.subscribe((state) => seen.push(state));
    const a = imports.importPaths("resident", ["/synthetic/a.fit"]);
    imports.holdPaths("onboarding", ["/synthetic/b.fit"]);
    await a;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual(["/synthetic/a.fit", "/synthetic/b.fit"]);
    return { imports, seen: seen.map((state) => state.status) };
  };

  it("F-2: A sets its ride aside and B imports but cannot reach the coach; the line says both", async () => {
    const { imports, seen } = await afterHeld(
      async () => result(0),
      result(1, "retryable-failure"),
    );
    expect(seen).toEqual([
      "idle",
      "running",
      "running",
      "failed",
      "running",
      "running",
      "succeeded",
    ]);
    expect(imports.state()).toMatchObject({
      status: "succeeded",
      result: {
        files: { total: 2, imported: 1, quarantined: 1 },
        publication: { status: "retryable-failure" },
      },
    });
    expect(imports.importedFileCount()).toBe(1);
  });

  it("F-2: A's result is unknown and B imports; the unconfirmed line stays and B is imported", async () => {
    const { imports, seen } = await afterHeld(
      () => Promise.reject(new Error("offline")),
      result(1),
    );
    expect(seen).toEqual(["idle", "running", "running", "failed", "running", "running", "failed"]);
    expect(imports.state()).toMatchObject({ status: "failed", result: null });
    expect(imports.importedFileCount()).toBe(1);
  });
});

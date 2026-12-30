import fc from "fast-check";
import { expect, it } from "vitest";
import { copyDesktopUpdateState } from "../src/main/update-state-machine.js";
import type { DesktopUpdateState } from "../src/main/update-state-machine.js";
import type { StoreUpdateMemory } from "../src/main/store-update-record.js";
import { parseUpdateState } from "../src/preload/update-state.js";
import {
  createFakeRecord,
  HOUR,
  LISTED,
  MINUTE,
  NEWER,
  openStoreApp,
  SECOND,
  type StoreSubject,
} from "./helpers/fake-store-updates.js";

const RUNS = Number(process.env.FV_RUNS ?? 1_000);
const PROPERTY_TIMEOUT_MS = 120_000;

const ANSWERS: Readonly<Record<string, readonly unknown[]>> = {
  list: [LISTED, NEWER, LISTED, NEWER, { kind: "empty" }, { kind: "no-store" }, { kind: "failed" }],
  "silent-allowed": [true, false, true, false, "failed"],
  "download-silent": ["done", "done", "failed"],
  "download-window": ["done", "done", "failed", "declined"],
  "install-silent": ["failed", "done"],
  "install-window": ["failed", "declined", "done"],
};

const step = fc.oneof(
  { weight: 9, arbitrary: fc.record({ kind: fc.constant("answer"), pick: fc.nat(100) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("report"), pick: fc.nat(99) }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constantFrom("download", "restart", "check", "reopen", "install"),
      pick: fc.constant(0),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("wait"),
      pick: fc.constantFrom(SECOND, MINUTE, 10 * MINUTE, HOUR, 6 * HOUR),
    }),
  },
);

const memory: fc.Arbitrary<StoreUpdateMemory> = fc.record(
  {
    downloaded: fc.boolean(),
    install: fc.constantFrom("started", "failed", "declined", "limit"),
  },
  { requiredKeys: ["downloaded"] },
);

async function answer(subject: StoreSubject, pick: number): Promise<void> {
  const name = subject.fake.names().at(-1);
  const answers = name === undefined ? undefined : ANSWERS[name];
  if (name === undefined || answers === undefined) return;
  await subject.fake.call(name).answer(answers[pick % answers.length]);
}

function shape(state: DesktopUpdateState): string {
  const { status } = state;
  const parts = ["notice", "stage", "installCall", "afterClick", "store"] as const;
  return [
    status,
    ...parts.flatMap((part) => (part in state ? [Reflect.get(state, part)] : [])),
  ].join(" ");
}

it(
  "reads each state of the Store controller in the preload, and knows no other",
  async () => {
    const seen = new Set<string>();
    const cross = (state: DesktopUpdateState): void => {
      seen.add(shape(state));
      const message = structuredClone(copyDesktopUpdateState(state));
      expect(parseUpdateState(parseUpdateState(message))).toStrictEqual(state);
    };
    await fc.assert(
      fc.asyncProperty(
        memory,
        fc.array(step, { minLength: 10, maxLength: 60 }),
        async (kept, steps) => {
          const disk = createFakeRecord(kept);
          const open = (): StoreSubject => {
            const next = openStoreApp({ disk });
            next.controller.subscribe(cross);
            cross(next.controller.state());
            return next;
          };
          let subject = open();
          for (const { kind, pick } of steps) {
            if (kind === "answer") await answer(subject, pick);
            if (
              kind === "report" &&
              subject.fake.names().at(-1)?.startsWith("download-") === true
            ) {
              const name = subject.fake.names().at(-1) ?? "";
              subject.fake
                .call(name)
                .report({ step: "downloading", downloadedBytes: pick, packageBytes: 100 });
            }
            if (kind === "wait") await subject.advance(pick);
            if (kind === "download") subject.download();
            if (kind === "restart") subject.restart();
            if (kind === "check") void subject.controller.check();
            if (kind === "install") subject.controller.completeInstallAfterDrain(() => undefined);
            if (kind === "reopen") {
              subject.controller.close();
              subject = open();
            }
            cross(subject.controller.state());
          }
        },
      ),
      { numRuns: RUNS, seed: 6 },
    );
    expect([...seen].sort()).toEqual([
      "asking-permission",
      "asking-restart",
      "asking-store",
      "available",
      "available download-failed",
      "available not-installed",
      "available not-started",
      "checking",
      "current",
      "downloaded not-installed true",
      "downloaded not-started true",
      "downloaded true",
      "downloading",
      "downloading true",
      "failed check",
      "failed install",
      "idle",
      "installing silent",
      "installing window",
      "store-managed",
    ]);
  },
  PROPERTY_TIMEOUT_MS,
);

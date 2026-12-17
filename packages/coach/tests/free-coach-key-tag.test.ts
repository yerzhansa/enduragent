import { afterEach, expect, it, vi } from "vitest";
import type * as Machine from "../src/free-coach/machine.js";
import {
  FREE_COACH_KEY,
  removeServiceFolders,
  serviceHarness,
  TEST_CREDITS_PER_USD,
  usd,
} from "./helpers/free-coach-service.js";

const tags = vi.hoisted(() => [] as (string | null)[]);
const storedTags = vi.hoisted(() => [] as (string | null)[]);
const inputTags = vi.hoisted(() => [] as (string | null)[]);

vi.mock("../src/free-coach/machine.js", async (importOriginal) => {
  const actual = await importOriginal<typeof Machine>();
  const stepFreeCoach: typeof actual.stepFreeCoach = (machine, input, context) => {
    tags.push(context.runtime.keyId);
    storedTags.push(context.runtime.keyId);
    if ("keyId" in input) {
      tags.push(input.keyId);
      inputTags.push(input.keyId);
    }
    return actual.stepFreeCoach(machine, input, context);
  };
  return { ...actual, stepFreeCoach };
});

afterEach(async () => {
  tags.length = 0;
  storedTags.length = 0;
  inputTags.length = 0;
  await removeServiceFolders();
});

const NEW_KEY = `sk-or-v1-${"1".repeat(64)}`;
const GRANTED = {
  status: "granted",
  remainingCredits: 30,
  creditsPerUsd: TEST_CREDITS_PER_USD,
} as const;

it("names each key with an opaque counter, never with the key's own bytes", async () => {
  const h = serviceHarness({ reads: [usd(30), usd(30)] });
  await h.signIn({ status: "granted", remainingCredits: 30, creditsPerUsd: TEST_CREDITS_PER_USD });
  await h.settled();
  const first = tags.find((tag) => tag !== null);
  h.runtime.key = NEW_KEY;
  h.service.enginePort.keyRefused({ key: FREE_COACH_KEY });
  h.service.start();
  await h.settled();
  const named = tags.filter((tag): tag is string => tag !== null);
  expect(named.length).toBeGreaterThan(2);
  for (const tag of named) {
    expect(tag).toMatch(/^key-\d+$/u);
    expect(FREE_COACH_KEY).not.toContain(tag);
    expect(NEW_KEY).not.toContain(tag);
  }
  expect(new Set(named).size).toBe(2);
  expect(named.at(-1)).not.toBe(first);
});

it("keeps no earlier key: a key that comes back after another one gets a new id", async () => {
  const h = serviceHarness({ reads: [usd(30), usd(30), usd(30)] });
  await h.signIn({ status: "granted", remainingCredits: 30, creditsPerUsd: TEST_CREDITS_PER_USD });
  await h.settled();
  const first = storedTags.at(-1);
  h.runtime.key = NEW_KEY;
  h.service.start();
  await h.settled();
  const second = storedTags.at(-1);
  h.runtime.key = FREE_COACH_KEY;
  h.service.start();
  await h.settled();
  const third = storedTags.at(-1);
  expect([first, second, third].every((tag) => tag?.startsWith("key-"))).toBe(true);
  expect(new Set([first, second, third]).size).toBe(3);
});

it.each(["sign out", "delete", "switch"] as const)(
  "forgets the key after %s: the same key afterwards gets a new id",
  async (how) => {
    const h = serviceHarness({ reads: [usd(30), usd(30)] });
    await h.signIn(GRANTED);
    await h.settled();
    const before = storedTags.at(-1);
    const key = h.runtime.key;
    if (how === "sign out") {
      h.runtime.key = "";
      await h.act({ kind: "signed-out" });
    } else if (how === "delete") {
      await h.act({ kind: "delete-started" });
      h.runtime.key = "";
      await h.act({ kind: "delete-ended", outcome: "erased" });
    } else {
      h.runtime.provider = "openrouter";
      await h.act({ kind: "switch-committed" });
    }
    expect(storedTags.at(-1)).toBeNull();
    h.runtime.provider = "enduragent-free";
    h.runtime.key = key;
    await h.signIn(GRANTED);
    await h.settled();
    expect(storedTags.at(-1)).toMatch(/^key-\d+$/u);
    expect(storedTags.at(-1)).not.toBe(before);
  },
);

it("forgets the key when an answer for it lands after sign out", async () => {
  const h = serviceHarness({ reads: [usd(30), usd(30)] });
  await h.signIn(GRANTED);
  await h.settled();
  const key = h.runtime.key;
  h.holdNextRead();
  h.service.start();
  h.runtime.key = "";
  await h.act({ kind: "signed-out" });
  h.answerHeldRead(usd(30));
  await h.settled();
  const late = inputTags.at(-1);
  expect(late).toMatch(/^key-\d+$/u);
  h.runtime.key = key;
  await h.signIn(GRANTED);
  await h.settled();
  expect(storedTags.at(-1)).toMatch(/^key-\d+$/u);
  expect(storedTags.at(-1)).not.toBe(late);
});

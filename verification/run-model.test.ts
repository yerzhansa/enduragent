import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runModel } from "./run-model.ts";
import { parseArguments } from "./run-model/arguments.ts";
import { createSource } from "./run-model/code-facts.ts";
import type { ModelSpec } from "./run-model/options.ts";
import { Stop } from "./run-model/stop.ts";
import { parseTrace, startTlc } from "./run-model/tlc.ts";

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "run-model-test-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const write = (file: string, text: string): string => {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};

const stopOf = (action: () => unknown): Stop => {
  try {
    action();
  } catch (error) {
    if (error instanceof Stop) return error;
    throw error;
  }
  throw new Error("The action did not stop.");
};

const model = (name: string, ...rules: readonly string[]): ModelSpec => ({
  name,
  dir: name,
  module: "Queue",
  flags: [],
  rules: rules.map((rule) => ({
    name: rule,
    says: "",
    breaksWhen: [],
    breakWith: [],
    witness: `${rule}Witness`,
  })),
  steps: {},
});

describe("parseArguments", () => {
  const models = [model("tap", "OneTap"), model("queue", "NoLoss", "InOrder")];

  it("checks every model and rule by default", () => {
    expect(parseArguments([], models)).toEqual({
      model: undefined,
      traceRule: undefined,
      confirm: false,
    });
  });

  it("reads --model, --trace and --confirm", () => {
    expect(parseArguments(["--model", "queue", "--trace", "InOrder"], models)).toEqual({
      model: "queue",
      traceRule: "InOrder",
      confirm: false,
    });
    expect(parseArguments(["--confirm"], models).confirm).toBe(true);
  });

  it.each([
    [["--fast"], "Unknown argument --fast. Use --model NAME, --trace RULE, or --confirm."],
    [["--model"], "--model requires a model name."],
    [["--trace"], "--trace requires a rule name."],
    [["--model", "chat"], "No model named chat. Models: tap, queue"],
    [["--trace", "Lost"], "No rule named Lost. Rules: OneTap, NoLoss, InOrder"],
    [
      ["--confirm", "--model", "tap"],
      "--confirm checks every model and rule; run it without --model or --trace.",
    ],
    [
      ["--trace", "OneTap", "--confirm"],
      "--confirm checks every model and rule; run it without --model or --trace.",
    ],
  ])("refuses %j with exit code 1", (argv, message) => {
    expect(stopOf(() => parseArguments(argv, models))).toMatchObject({ exitCode: 1, message });
  });
});

describe("the start of a function", () => {
  const code = [
    "// function save(input: { is only a comment }",
    'const text = "function save(input: {";',
    "class Store {",
    "  save(input: { id: string }): void {",
    '    write("}", input.id);',
    "  }",
    "}",
    "schedule(async () => {",
    "  await flush();",
    "});",
    "function later() {",
    "  return 1;",
    "}",
    "",
  ].join("\n");
  const body = '  save(input: { id: string }): void {\n    write("}", input.id);\n  }'.trim();

  it("is the first brace outside parentheses, whatever the needle ends with", () => {
    write("store.ts", code);
    const source = createSource(root, "first-free-brace");
    expect(source.block("store.ts", "save(input: { id")).toBe(body);
    expect(source.block("store.ts", "  save(input: {").trim()).toBe(body);
    expect(source.block("store.ts", "schedule(async () => {")).toMatch(/function later[^]*\}$/);
  });

  it("is the brace that ends the needle, when the model asks for that", () => {
    write("store.ts", code);
    const source = createSource(root, "needle-brace");
    expect(source.block("store.ts", "schedule(async () => {")).toBe(
      "schedule(async () => {\n  await flush();\n}",
    );
    expect(source.block("store.ts", "  save(input: {").trim()).toBe("save(input: { id: string }");
    expect(source.block("store.ts", "save(input: { id")).toBe(body);
  });

  it("finds the nth place, a whole call and a whole statement", () => {
    write("calls.ts", 'run(a, ")");\nrun(b, (c) => c);\nconst list = [1, 2], other = 3;\n');
    const source = createSource(root, "needle-brace");
    expect(source.call("calls.ts", "run(a")).toBe('run(a, ")")');
    expect(source.statement("calls.ts", "const list")).toBe("const list = [1, 2],");
    write("twice.ts", "f() { one }\nf() { two }\n");
    expect(source.block("twice.ts", "f()", 2)).toBe("f() { two }");
  });

  it("stops with exit code 3 when the file or the text is gone", () => {
    write("store.ts", code);
    const source = createSource(root, "needle-brace");
    expect(stopOf(() => source.block("store.ts", "remove(\n  id")).message).toBe(
      'STALE: store.ts: cannot find "remove(". The code moved; re-read it, then update scripts/facts.ts.',
    );
    expect(stopOf(() => source.read("gone.ts"))).toMatchObject({ exitCode: 3 });
  });
});

describe("startTlc", () => {
  const start = (java: string) =>
    startTlc({
      java,
      jar: "tla2tools.jar",
      modelFolder: join(root, "model"),
      module: "Queue",
      config: "SPECIFICATION Spec\n",
      workers: 2,
      label: "verify-queue",
    });
  const fakeJava = (script: string): string => {
    const path = write("java", `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  };
  const tempFolders = (output: string): string[] =>
    [...output.matchAll(/^-Djava\.io\.tmpdir=(.*)$/gm)].map((match) => match[1] ?? "");

  it("gives each start its own temp folder and removes it at the end", () => {
    write("model/Queue.tla", "---- MODULE Queue ----\n");
    const java = fakeJava('cat Queue.tla MC.cfg; mkdir states; printf "%s\\n" "$@"');
    const first = start(java);
    const second = start(java);
    expect(first).toContain("---- MODULE Queue ----\nSPECIFICATION Spec\n");
    expect(first).toContain(`-DTLA-Library=${join(root, "model")}\n`);
    expect(first).toContain("-workers\n2\n");
    const folders = [...tempFolders(first), ...tempFolders(second)];
    expect(new Set(folders).size).toBe(2);
    for (const folder of folders) {
      expect(basename(folder)).toMatch(/^verify-queue-/);
      expect(existsSync(folder)).toBe(false);
    }
  });

  it("removes the temp folder after TLC fails, and when a model file is missing", () => {
    write("model/Queue.tla", "");
    const [folder = ""] = tempFolders(start(fakeJava('printf "%s\\n" "$@"; exit 1')));
    expect(basename(folder)).toMatch(/^verify-queue-/);
    expect(existsSync(folder)).toBe(false);

    vi.stubEnv("TMPDIR", root);
    rmSync(join(root, "model"), { recursive: true });
    expect(() => start("java")).toThrow("Queue.tla");
    expect(readdirSync(root).filter((name) => name.startsWith("verify-queue-"))).toEqual([]);
  });
});

describe("parseTrace", () => {
  const output = [
    "Error: Invariant NoLoss is violated.",
    "State 1: <Initial predicate>",
    "/\\ queue = <<>>",
    '/\\ turn = [id |-> 1, state |-> "open"]',
    "",
    "State 2: <Send line 10, col 3 to line 12, col 20 of module Queue>",
    "/\\ queue = <<>>",
    "/\\ turn = [id |-> 1,",
    '  state |-> "sent"]',
    "",
    "4 states generated, 3 distinct states found, 0 states left on queue.",
  ].join("\n");

  it("lists the changed variables from step 2 on", () => {
    expect(parseTrace(output, "variables")).toEqual([
      { action: "Initial", changes: [] },
      { action: "Send", changes: ['turn = [id |-> 1, state |-> "sent"]'] },
    ]);
  });

  it("lists the changed fields, and all of step 1", () => {
    expect(parseTrace(output, "fields")).toEqual([
      { action: "Initial", changes: ["queue = <<>>", "turn.id = 1", 'turn.state = "open"'] },
      { action: "Send", changes: ['turn.state = "sent"'] },
    ]);
  });
});

describe("runModel", () => {
  const run = (argv: readonly string[]) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const exitCode = runModel(
      {
        script: pathToFileURL(join(root, "verification/models/verify-queue/scripts/check.ts")).href,
        models: [model("queue", "NoLoss")],
        covered: [{ file: "src/queue.ts", kind: "block", needle: "send(", models: "queue" }],
        blockStart: "needle-brace",
        skillNamesSyncCommit: true,
      },
      argv,
    );
    return { exitCode, errors: errors.mock.calls.flat() };
  };

  it("returns exit code 1 for a wrong argument", () => {
    expect(run(["--fast"])).toEqual({
      exitCode: 1,
      errors: ["Unknown argument --fast. Use --model NAME, --trace RULE, or --confirm."],
    });
  });

  it("reads the code from the repository of the model, and returns exit code 3 when it moved", () => {
    write("src/queue.ts", "post() {}\n");
    expect(run([])).toEqual({
      exitCode: 3,
      errors: [
        'STALE: src/queue.ts: cannot find "send(". The code moved; re-read it, then update scripts/facts.ts.',
      ],
    });
  });
});

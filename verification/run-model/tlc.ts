// Finds Java and TLC, starts TLC, and reads its counterexamples.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Stop } from "./stop.ts";

const TLC_VERSION = "1.7.4";
const TLC_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLC_VERSION}/tla2tools.jar`;
const TLC_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";

function miseJavaCandidates(): string[] {
  const root = join(homedir(), ".local", "share", "mise", "installs", "java");
  if (!existsSync(root)) return [];
  try {
    return readdirSync(root)
      .filter((entry) => !entry.startsWith("."))
      .flatMap((entry) => [
        join(root, entry, "bin", "java"),
        join(root, entry, "Contents", "Home", "bin", "java"),
      ]);
  } catch {
    return [];
  }
}

export function findJava(): string {
  const candidates = [
    process.env.JAVA,
    process.env.JAVA_HOME === undefined ? undefined : join(process.env.JAVA_HOME, "bin/java"),
    "java",
    ...miseJavaCandidates(),
  ];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === "") continue;
    const probe = spawnSync(candidate, ["-version"], { encoding: "utf8" });
    if (probe.status === 0) return candidate;
  }
  throw new Stop(
    2,
    "No Java runtime found. Install Java 11+ (for example via mise or Homebrew Temurin) or set JAVA.",
  );
}

export function findTlc(): string {
  const configured = process.env.TLA2TOOLS;
  const cacheRoot = process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache");
  const jar = configured ?? join(cacheRoot, "enduragent-verify", `tla2tools-${TLC_VERSION}.jar`);
  const verified = (): boolean =>
    existsSync(jar) && createHash("sha256").update(readFileSync(jar)).digest("hex") === TLC_SHA256;
  if (verified()) return jar;
  if (configured !== undefined) {
    throw new Stop(
      2,
      `TLA2TOOLS points at ${jar}, which is missing or does not match TLC ${TLC_VERSION}.`,
    );
  }
  mkdirSync(dirname(jar), { recursive: true });
  const download = spawnSync("curl", ["-fsSL", "-o", jar, TLC_URL], { stdio: "inherit" });
  if (download.status !== 0 || !verified()) {
    rmSync(jar, { force: true });
    throw new Stop(
      2,
      `Could not fetch TLC ${TLC_VERSION} from ${TLC_URL} with SHA-256 ${TLC_SHA256}.`,
    );
  }
  return jar;
}

export interface TlcStart {
  readonly java: string;
  readonly jar: string;
  /** The folder with the .tla file. */
  readonly modelFolder: string;
  readonly module: string;
  readonly config: string;
  readonly workers: number | "auto";
  /** The start of the name of the temp folder. */
  readonly label: string;
}

/**
 * Starts TLC in a temp folder of its own and returns what it printed. TLC copies its standard
 * modules to java.io.tmpdir and deletes them at its end, so two runs must not share that folder.
 */
export function startTlc(start: TlcStart): string {
  const work = mkdtempSync(join(tmpdir(), `${start.label}-`));
  try {
    const moduleFile = `${start.module}.tla`;
    writeFileSync(join(work, moduleFile), readFileSync(join(start.modelFolder, moduleFile)));
    writeFileSync(join(work, "MC.cfg"), start.config);
    const result = spawnSync(
      start.java,
      [
        "-XX:+UseParallelGC",
        `-Djava.io.tmpdir=${work}`,
        `-DTLA-Library=${start.modelFolder}`,
        "-cp",
        start.jar,
        "tlc2.TLC",
        "-workers",
        String(start.workers),
        "-config",
        "MC.cfg",
        "-metadir",
        join(work, "states"),
        moduleFile,
      ],
      { cwd: work, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    return `${result.stdout}${result.stderr}`;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export interface TraceStep {
  readonly action: string;
  readonly changes: readonly string[];
}

type TlaValue = string | readonly TlaValue[] | { readonly [key: string]: TlaValue };

function parseValue(text: string): TlaValue {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|<<|>>|\|->|[[\]{}(),]|[^\s[\]{}(),"<>|]+|\S/g) ?? [];
  let at = 0;
  const value = (): TlaValue => {
    const token = tokens[at++];
    if (token === "[") {
      const record: Record<string, TlaValue> = {};
      while (tokens[at] !== "]" && at < tokens.length) {
        const key = tokens[at++] ?? "";
        at += 1;
        record[key] = value();
        if (tokens[at] === ",") at += 1;
      }
      at += 1;
      return record;
    }
    if (token === "<<" || token === "{") {
      const close = token === "<<" ? ">>" : "}";
      const items: TlaValue[] = [];
      while (tokens[at] !== close && at < tokens.length) {
        items.push(value());
        if (tokens[at] === ",") at += 1;
      }
      at += 1;
      if (token === "{" && items.every((item) => typeof item === "string")) {
        return `{${items.join(", ")}}`;
      }
      return items;
    }
    return token ?? "";
  };
  const parsed = value();
  return at === tokens.length ? parsed : text;
}

function flatten(prefix: string, value: TlaValue, into: Map<string, string>): void {
  if (typeof value === "string") {
    into.set(prefix, value);
  } else if (Array.isArray(value)) {
    if (value.every((item) => typeof item === "string"))
      into.set(prefix, `<<${value.join(", ")}>>`);
    else value.forEach((item, index) => flatten(`${prefix}[${index + 1}]`, item, into));
  } else {
    for (const [key, item] of Object.entries(value)) flatten(`${prefix}.${key}`, item, into);
  }
}

function fieldsOf(variables: ReadonlyMap<string, string>): Map<string, string> {
  const fields = new Map<string, string>();
  for (const [name, text] of variables) flatten(name, parseValue(text), fields);
  return fields;
}

export function parseTrace(output: string, detail: "variables" | "fields"): TraceStep[] {
  const steps: TraceStep[] = [];
  let previous = new Map<string, string>();
  for (const chunk of output.split(/\n(?=State \d+: )/).slice(1)) {
    const header = /^State \d+: <?(\w+)/.exec(chunk);
    const variables = new Map<string, string>();
    let name: string | undefined;
    for (const line of chunk.split("\n").slice(1)) {
      const assignment = /^\/\\ (\w+) = (.*)$/.exec(line);
      if (assignment !== null) {
        name = assignment[1] ?? "";
        variables.set(name, assignment[2] ?? "");
      } else if (name !== undefined && line.startsWith(" ")) {
        variables.set(name, `${variables.get(name)} ${line.trim()}`);
      } else if (line.trim() === "") break;
    }
    const values = detail === "fields" ? fieldsOf(variables) : variables;
    const listed = detail === "fields" || steps.length > 0;
    const changes = [...values]
      .filter(([entry, value]) => listed && previous.get(entry) !== value)
      .map(([entry, value]) => `${entry} = ${value}`);
    steps.push({ action: header?.[1] ?? "?", changes });
    previous = values;
  }
  return steps;
}

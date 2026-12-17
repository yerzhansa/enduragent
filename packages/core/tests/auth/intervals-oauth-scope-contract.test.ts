import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { IntervalsClient } from "intervals-icu-api";
import { describe, expect, it } from "vitest";
import {
  INTERVALS_OAUTH_SCOPE,
  intervalsScopeAllows,
  type IntervalsScope,
} from "../../src/auth/intervals-oauth.js";

type Needs = IntervalsScope | "sign-in-endpoint";

interface IntervalsWrite {
  readonly file: string;
  readonly call: string;
  readonly count: number;
  readonly needs: Needs;
}

const INTERVALS_WRITES: readonly IntervalsWrite[] = [
  { file: "packages/coach/src/one-ftp-icu.ts", call: "PUT", count: 1, needs: "SETTINGS:WRITE" },
  ...(["create", "update", "delete"] as const).flatMap((verb) => [
    {
      file: "packages/coach/src/planning-calendar.ts",
      call: `events.${verb}`,
      count: 2,
      needs: "CALENDAR:WRITE" as const,
    },
    {
      file: "packages/core/src/athlete-data.ts",
      call: `events.${verb}`,
      count: 1,
      needs: "CALENDAR:WRITE" as const,
    },
    {
      file: "packages/core/src/workout-change-sets/calendar.ts",
      call: `events.${verb}`,
      count: 1,
      needs: "CALENDAR:WRITE" as const,
    },
  ]),
  {
    file: "packages/coach/src/custom-workouts/changed.ts",
    call: "events.update",
    count: 1,
    needs: "CALENDAR:WRITE",
  },
  {
    file: "packages/coach/src/custom-workouts/remove.ts",
    call: "events.delete",
    count: 1,
    needs: "CALENDAR:WRITE",
  },
  {
    file: "packages/sport-running/src/tools.ts",
    call: "events.create",
    count: 1,
    needs: "CALENDAR:WRITE",
  },
  {
    file: "packages/sync-intervals-icu/src/source.ts",
    call: "POST",
    count: 1,
    needs: "ACTIVITY:READ",
  },
  {
    file: "packages/core/src/auth/intervals-oauth.ts",
    call: "POST",
    count: 1,
    needs: "sign-in-endpoint",
  },
  {
    file: "packages/core/src/auth/intervals-oauth.ts",
    call: "DELETE",
    count: 1,
    needs: "sign-in-endpoint",
  },
];

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const RESOURCES = [
  "athlete",
  "activities",
  "wellness",
  "events",
  "workouts",
  "powerCurves",
  "folders",
  "gear",
] as const;
const WRITE_VERB = /^(create|update|delete)/u;
const READ_VERB = /^(get|list|download|export|find|reject)/u;
const RAW_WRITE = /method:\s*"(PUT|POST|DELETE|PATCH)"/gu;
const TALKS_TO_INTERVALS = /intervals\.icu|intervals-icu-api/u;
const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", "out", "tests", "test"]);

function resourceMethods(): ReadonlyMap<string, readonly string[]> {
  const client = new IntervalsClient({
    apiKey: "contract",
    athleteId: "0",
    fetch: () => Promise.reject(new TypeError("offline")),
  });
  return new Map(
    RESOURCES.map((resource) => {
      const target: object = client[resource];
      const names = new Set<string>();
      for (
        let prototype: object | null = Object.getPrototypeOf(target);
        prototype !== null && prototype !== Object.prototype;
        prototype = Object.getPrototypeOf(prototype)
      ) {
        for (const name of Object.getOwnPropertyNames(prototype)) {
          if (name !== "constructor") names.add(name);
        }
      }
      return [resource, [...names].sort()];
    }),
  );
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourceFiles(path);
    return /\.(ts|tsx|mts|cts)$/u.test(entry.name) && !/\.(test|spec)\./u.test(entry.name)
      ? [path]
      : [];
  });
}

function sourceRoots(): string[] {
  return ["packages", "apps"].flatMap((group) =>
    readdirSync(join(ROOT, group), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(ROOT, group, entry.name, "src"))
      .filter((path) => {
        try {
          return readdirSync(path).length > 0;
        } catch {
          return false;
        }
      }),
  );
}

function writesInSource(): Map<string, number> {
  const methods = resourceMethods();
  const clientWrites = [...methods].flatMap(([resource, names]) =>
    names
      .filter((name) => WRITE_VERB.test(name))
      .map((name) => ({
        call: `${resource}.${name}`,
        pattern: new RegExp(`\\b${resource}\\s*\\.\\s*${name}\\s*\\(`, "gu"),
      })),
  );
  const found = new Map<string, number>();
  const add = (key: string, count: number): void => {
    if (count > 0) found.set(key, (found.get(key) ?? 0) + count);
  };
  for (const root of sourceRoots()) {
    for (const path of sourceFiles(root)) {
      const text = readFileSync(path, "utf8");
      const file = relative(ROOT, path).split("\\").join("/");
      for (const { call, pattern } of clientWrites) {
        add(`${file} ${call}`, [...text.matchAll(pattern)].length);
      }
      if (!TALKS_TO_INTERVALS.test(text)) continue;
      for (const match of text.matchAll(RAW_WRITE)) add(`${file} ${match[1]}`, 1);
    }
  }
  return found;
}

describe("intervals.icu OAuth scope contract", () => {
  it("classifies every intervals-icu-api resource method as a read or a write", () => {
    const unclassified = [...resourceMethods()].flatMap(([resource, names]) =>
      names
        .filter((name) => !WRITE_VERB.test(name) && !READ_VERB.test(name))
        .map((name) => `${resource}.${name}`),
    );
    expect(unclassified).toEqual([]);
  });

  it("lists every request the app makes to intervals.icu that is not a GET", () => {
    const expected = new Map(
      INTERVALS_WRITES.map((write) => [`${write.file} ${write.call}`, write.count]),
    );
    expect(Object.fromEntries(writesInSource())).toEqual(Object.fromEntries(expected));
  });

  it("asks intervals.icu for every scope those requests need", () => {
    const missing = INTERVALS_WRITES.filter(
      (write) =>
        write.needs !== "sign-in-endpoint" &&
        !intervalsScopeAllows(INTERVALS_OAUTH_SCOPE, write.needs),
    ).map((write) => `${write.file} ${write.call} needs ${write.needs}`);
    expect(missing).toEqual([]);
  });

  it("reads WRITE as READ and WRITE, and nothing else", () => {
    expect(intervalsScopeAllows("CALENDAR:WRITE", "CALENDAR:READ")).toBe(true);
    expect(intervalsScopeAllows("CALENDAR:WRITE", "CALENDAR:WRITE")).toBe(true);
    expect(intervalsScopeAllows("SETTINGS:READ", "SETTINGS:WRITE")).toBe(false);
    expect(intervalsScopeAllows("ACTIVITY:READ, SETTINGS:WRITE", "SETTINGS:WRITE")).toBe(true);
    expect(intervalsScopeAllows("ACTIVITY:WRITE", "SETTINGS:READ")).toBe(false);
    expect(intervalsScopeAllows("", "ACTIVITY:READ")).toBe(false);
  });
});

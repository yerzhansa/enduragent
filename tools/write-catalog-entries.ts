import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { LanguageTagSchema, type LanguageTag } from "../packages/coach-contract/src/language.js";
import { expectedKeys, sourceHash } from "./check-catalog-coverage.js";
import { runGateCli } from "./lint-fs.js";

const GATE = "write-catalog-entries";
const CATALOGS = "packages/i18n/catalogs";

const entriesSchema = z.partialRecord(
  LanguageTagSchema,
  z.record(z.string().min(1), z.string().min(1).nullable()),
);

export type CatalogEntries = Partial<Record<LanguageTag, Record<string, string | null>>>;

type Tree = { [name: string]: Tree | string };

const metaSchema = z.object({
  keys: z.record(
    z.string(),
    z.object({ sourceHash: z.string(), translatedBy: z.enum(["model", "human"]) }),
  ),
});

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function writeJson(file: string, value: unknown): void {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function setPath(tree: Tree, key: string, value: string | null): void {
  const names = key.split(".");
  const leaf = names.pop() ?? key;
  const parents: Tree[] = [tree];
  for (const name of names) {
    const parent = parents.at(-1) ?? tree;
    const child = parent[name];
    if (typeof child === "object") {
      parents.push(child);
      continue;
    }
    if (typeof child === "string") throw new Error(`${GATE}: ${key}: ${name} is a string`);
    if (value === null) return;
    const created: Tree = {};
    parent[name] = created;
    parents.push(created);
  }
  const owner = parents.at(-1) ?? tree;
  if (value !== null) {
    if (typeof owner[leaf] === "object") throw new Error(`${GATE}: ${key} is a group of keys`);
    owner[leaf] = value;
    return;
  }
  delete owner[leaf];
  for (let index = names.length - 1; index >= 0; index -= 1) {
    const parent = parents[index] ?? tree;
    const name = names[index] ?? "";
    const child = parent[name];
    if (typeof child === "object" && Object.keys(child).length === 0) delete parent[name];
  }
}

function sortTree(tree: Tree): Tree {
  return Object.fromEntries(
    Object.keys(tree)
      .sort((left, right) => left.localeCompare(right))
      .map((name) => {
        const child = tree[name] ?? "";
        return [name, typeof child === "string" ? child : sortTree(child)];
      }),
  );
}

function flatten(tree: Tree, prefix = "", out = new Map<string, string | null>()) {
  for (const [name, child] of Object.entries(tree)) {
    const key = prefix === "" ? name : `${prefix}.${name}`;
    if (typeof child === "string") out.set(key, child);
    else flatten(child, key, out);
  }
  return out;
}

export function writeCatalogEntries(
  entries: CatalogEntries,
  catalogDirectory: string = CATALOGS,
): void {
  const englishFile = join(catalogDirectory, "en.json");
  const english = readJson(englishFile) as Tree;
  for (const [key, value] of Object.entries(entries.en ?? {})) setPath(english, key, value);
  const englishValues = flatten(english);
  const writes: [file: string, value: unknown][] = [[englishFile, sortTree(english)]];

  for (const [tag, values] of Object.entries(entries)) {
    if (tag === "en" || values === undefined) continue;
    const catalogFile = join(catalogDirectory, `${tag}.json`);
    const metaFile = join(catalogDirectory, `${tag}.meta.json`);
    const catalog = readJson(catalogFile) as Tree;
    const meta = metaSchema.parse(readJson(metaFile));
    const sources = expectedKeys(englishValues, LanguageTagSchema.parse(tag));
    for (const [key, value] of Object.entries(values)) {
      setPath(catalog, key, value);
      if (value === null) {
        delete meta.keys[key];
        continue;
      }
      const source = sources.get(key);
      if (source === undefined || source === null) {
        throw new Error(`${GATE}: ${tag}: ${key} has no English source`);
      }
      meta.keys[key] = { sourceHash: sourceHash(source), translatedBy: "model" };
    }
    writes.push([catalogFile, catalog], [metaFile, meta]);
  }
  for (const [file, value] of writes) writeJson(file, value);
}

export function main(argv: readonly string[]): number {
  if (argv.length !== 1) {
    console.error(`${GATE}: usage: tsx tools/${GATE}.ts <entries.json>`);
    return 1;
  }
  const entries = entriesSchema.parse(readJson(argv[0] ?? ""));
  writeCatalogEntries(entries);
  const languages = Object.keys(entries).length;
  const keys = new Set(Object.values(entries).flatMap((values) => Object.keys(values ?? {})));
  console.log(`${GATE}: wrote ${keys.size} keys across ${languages} catalogs.`);
  return 0;
}

runGateCli(import.meta.url, main);

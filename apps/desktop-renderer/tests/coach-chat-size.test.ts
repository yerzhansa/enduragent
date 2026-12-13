import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCE = "apps/desktop-renderer/src/";
const ONE_FILE = 800;

const files = ["coach-chat/", "ui/coach-chat/"].flatMap((folder) =>
  readdirSync(`${REPO}${SOURCE}${folder}`, { recursive: true, encoding: "utf8" })
    .map((file) => `${SOURCE}${folder}${file.replaceAll("\\", "/")}`)
    .filter((file) => /\.(ts|tsx|css)$/u.test(file)),
);

describe("the size of the new Chat", () => {
  it("no file is above 800 lines", () => {
    expect(files.length).toBeGreaterThan(0);
    const long = files.filter(
      (file) => readFileSync(`${REPO}${file}`, "utf8").split("\n").length - 1 > ONE_FILE,
    );
    expect(long).toEqual([]);
  });

  it("no file has an exception in the code quality baseline", () => {
    const baseline = readFileSync(`${REPO}tools/code-quality-baseline.json`, "utf8");
    expect(files.filter((file) => baseline.includes(`"${file}"`))).toEqual([]);
  });
});

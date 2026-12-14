import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { selectMutableFiles } from "./mutate-diff.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

describe("tools/mutate-diff", () => {
  it("keeps only existing production TypeScript files under packages/*/src and apps/*/src", () => {
    const selected = selectMutableFiles(
      [
        "packages/engine/src/usage-cost.ts",
        "packages/engine/src/index.ts",
        "packages/coach/src/coach-timeline/canonical-json.ts",
        "packages/core/tests/reference-arbitraries.test.ts",
        "packages/core/src/model-catalog-seed.generated.ts",
        "tools/mutate-diff.ts",
        "README.md",
        "packages/engine/src/does-not-exist.ts",
      ],
      REPO_ROOT,
    );
    expect(selected).toEqual([
      "packages/coach/src/coach-timeline/canonical-json.ts",
      "packages/engine/src/usage-cost.ts",
    ]);
  });

  it("deduplicates and normalizes path separators", () => {
    const selected = selectMutableFiles(
      ["packages\\engine\\src\\usage-cost.ts", "packages/engine/src/usage-cost.ts"],
      REPO_ROOT,
    );
    expect(selected).toEqual(["packages/engine/src/usage-cost.ts"]);
  });
});

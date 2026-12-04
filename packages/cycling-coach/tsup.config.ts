import { copyFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "tsup";
import { generateLegalArtifacts } from "./build/legal-artifacts.js";
import { jsonBytes } from "../../tools/model-catalog-bytes.js";
import { BUNDLED_MODEL_CATALOG_ARTIFACT } from "../../tools/bundled-model-catalog-artifact.js";
import { GENERATED_MODEL_CATALOG_SEED } from "../core/src/model-catalog-seed.generated.js";

const packageRoot = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(packageRoot, "../..");
const workoutChartFontPath = createRequire(import.meta.url).resolve(
  "@fontpkg/noto-sans-cjk-sc/NotoSansCJKsc-Regular.otf",
);

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  sourcemap: true,
  metafile: true,
  esbuildOptions(options) {
    options.absWorkingDir = repoRoot;
    options.entryPoints = [resolve(packageRoot, "src/index.ts")];
    options.outdir = resolve(packageRoot, "dist");
    options.legalComments = "eof";
  },
  clean: true,
  splitting: false,
  define: {
    "process.env.ENDURAGENT_USAGE_EVENTS_BUILD": JSON.stringify("official"),
  },
  noExternal: [/^@enduragent\//],
  banner: {
    js: [
      "#!/usr/bin/env node",
      'import { createRequire as __createRequire } from "node:module";',
      "const require = __createRequire(import.meta.url);",
    ].join("\n"),
  },
  onSuccess: async () => {
    await generateLegalArtifacts();
    copyFileSync(workoutChartFontPath, resolve(packageRoot, "dist/workout-chart-font.otf"));
    copyFileSync(
      resolve(repoRoot, "packages/core/src/channels/workout-chart-font.LICENSE.txt"),
      resolve(packageRoot, "dist/workout-chart-font.LICENSE.txt"),
    );
    writeFileSync(
      join(packageRoot, "dist", BUNDLED_MODEL_CATALOG_ARTIFACT),
      jsonBytes(GENERATED_MODEL_CATALOG_SEED),
    );
  },
});

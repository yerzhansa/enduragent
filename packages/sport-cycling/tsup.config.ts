import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    migrate: "src/migrate.ts",
    "workout-import/index": "src/workout-import/index.ts",
    "workout-import/worker": "src/workout-import/worker.ts",
    "trainer/index": "src/trainer/index.ts",
  },
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  splitting: false,
  loader: { ".md": "text" },
});

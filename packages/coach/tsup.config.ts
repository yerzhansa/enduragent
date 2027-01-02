import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    "abortable-operation": "src/abortable-operation.ts",
    "account-identity": "src/account-identity.ts",
    runtime: "src/runtime.ts",
    backfill: "src/backfill.ts",
    "backfill-benchmark": "src/backfill-benchmark.ts",
    "backfill-command": "src/backfill-command.ts",
    capture: "src/capture.ts",
    "local-bundle-producer": "src/local-bundle-producer.ts",
    "store-runtime": "src/store-runtime.ts",
    "local-runner": "src/local-runner.ts",
    serve: "src/serve.ts",
    enduragent: "src/enduragent.ts",
    "ride-file-worker": "src/ride-file-worker.ts",
  },
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  splitting: false,
  removeNodeProtocol: false,
});

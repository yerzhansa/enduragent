import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "electron-vite";
import { createDesktopViteConfig } from "../../../electron.vite.config.js";

const output = process.env.STORE_UPDATES_FIXTURE_OUTPUT;
if (output === undefined) throw new TypeError();

export default defineConfig({
  main: mergeConfig(createDesktopViteConfig().main ?? {}, {
    resolve: {
      alias: [
        {
          find: /^\.\/store-updates\.js$/u,
          replacement: resolve(process.cwd(), "tests/fixtures/store-updates/store-updates.ts"),
        },
      ],
    },
    build: { outDir: output },
  }),
});

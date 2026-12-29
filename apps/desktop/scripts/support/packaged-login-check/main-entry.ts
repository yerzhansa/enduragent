import { app } from "electron";
import { runLoginCheckStartup } from "./process-safety.js";
import { consumeAcceptanceStartupMarker } from "./startup-mode.js";

await runLoginCheckStartup({
  input: process.stdin,
  beforeImport: () => consumeAcceptanceStartupMarker(process.env, app),
  importProduction: () => import(new URL("../main/index.js", import.meta.url).href),
  quit: () => app.quit(),
  report: (diagnostic) => process.stderr.write(`${diagnostic}\n`),
  exit: (code) => app.exit(code),
});

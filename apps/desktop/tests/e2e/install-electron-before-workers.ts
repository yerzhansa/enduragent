import { existsSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export default function installElectronBeforeWorkersStart(): void {
  const executable = require("electron") as string;
  if (!existsSync(executable)) throw new Error(`Electron is missing at ${executable}`);
}

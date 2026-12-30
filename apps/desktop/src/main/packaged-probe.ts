import { app } from "electron";
import { runKeychainBindingProbe } from "./keychain-binding-probe.js";
import { runWindowsStoreBindingProbe } from "./windows-store-binding-probe.js";

const PROBES = new Map([
  ["--desktop-keychain-binding-probe", runKeychainBindingProbe],
  ["--desktop-windows-store-binding-probe", runWindowsStoreBindingProbe],
]);

export function startRequestedPackagedProbe(argv: readonly string[]): boolean {
  for (const [argument, run] of PROBES) {
    if (!argv.includes(argument)) continue;
    void run().catch(() => app.exit(1));
    return true;
  }
  return false;
}

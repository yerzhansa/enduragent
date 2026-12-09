import { app, utilityProcess } from "electron";
import { isUtilityTerminalFrame } from "./supervisor.js";

export async function runDesktopRuntimeSmoke(input: {
  readonly utilityEntry: string;
  readonly hidden: boolean;
}): Promise<void> {
  await app.whenReady();
  if (input.hidden) app.dock?.hide();
  const child = utilityProcess.fork(input.utilityEntry, ["--desktop-runtime-smoke"], {
    serviceName: "enduragent desktop runtime",
    stdio: "pipe",
  });
  child.stdout?.pipe(process.stdout);
  child.stderr?.resume();
  child.on("message", (message) => {
    if (isUtilityTerminalFrame(message)) child.postMessage({ type: "terminal-ack" });
  });
  const exitCode = await new Promise<number>((resolveExit) => {
    child.once("exit", (code) => resolveExit(Number.isInteger(code) ? code : 1));
  });
  app.exit(exitCode);
}

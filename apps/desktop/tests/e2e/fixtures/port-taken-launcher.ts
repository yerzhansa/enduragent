import { spawn } from "node:child_process";
import { connect, createServer } from "node:net";

const [electron, application, otherAppPorts, ...args] = process.argv.slice(2);
if (electron === undefined || application === undefined || otherAppPorts === undefined) {
  throw new TypeError("expected the Electron binary, the application and the ports of another app");
}
const others = JSON.parse(otherAppPorts) as Record<string, number>;

for (const [option, otherPort] of Object.entries(others)) {
  const asked = args.find((arg) => arg.startsWith(`${option}=`))?.slice(option.length + 1);
  if (asked === undefined || asked === "0") continue;
  const server = createServer((client) => {
    const other = connect(otherPort, "127.0.0.1");
    client.on("error", () => other.destroy());
    other.on("error", () => client.destroy());
    client.pipe(other).pipe(client);
  });
  await new Promise<void>((ready) => {
    server.listen(Number(asked), "127.0.0.1", ready);
  });
}

const child = spawn(electron, [...args, application], { stdio: "inherit" });
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.once("exit", (code) => process.exit(code ?? 1));

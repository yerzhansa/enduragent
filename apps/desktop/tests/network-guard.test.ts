import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { startNetworkGuard, type NetworkGuard } from "./helpers/network-guard.js";

const run = promisify(execFile);

// 192.0.2.0/24 and `.example` are reserved for documentation, so a broken guard reaches nothing real.
const attempts = `
const https = require("node:https");
const net = require("node:net");
const outcome = (name) => (error) => console.log(name, error.code ?? error.cause?.code);
const settled = [
  new Promise((done) => https.get("https://192.0.2.1/catalog.json", () => done(console.log("https-ip REACHED"))).on("error", (error) => done(outcome("https-ip")(error)))),
  new Promise((done) => net.connect(443, "probe.example").on("error", (error) => done(outcome("net-host")(error)))),
  fetch("https://probe.example/").then(() => console.log("fetch-host REACHED"), outcome("fetch-host")),
  fetch("https://probe.invalid/").then(() => console.log("fetch-invalid REACHED"), outcome("fetch-invalid")),
  fetch(process.argv[1]).then((response) => console.log("loopback", response.status), outcome("loopback")),
];
Promise.all(settled).then(() => process.exit(0));
`;

describe("network guard", () => {
  let directory: string | undefined;
  let guard: NetworkGuard | undefined;

  afterEach(async () => {
    await guard?.close();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  });

  async function runGuarded(script: string): Promise<string> {
    directory = await mkdtemp(join(tmpdir(), "network-guard-"));
    guard = await startNetworkGuard(directory);
    const local = createServer((_request, response) => response.end("ok"));
    await new Promise<void>((ready) => local.listen(0, "127.0.0.1", ready));
    try {
      const { port } = local.address() as AddressInfo;
      const { stdout } = await run(
        process.execPath,
        [...guard.nodeArguments, "-e", script, `http://127.0.0.1:${port}/`],
        { env: { ...process.env, ...guard.environment }, timeout: 10_000 },
      );
      return stdout;
    } finally {
      local.close();
    }
  }

  it("refuses every non-local connection before it leaves the machine and keeps loopback open", async () => {
    const stdout = await runGuarded(attempts);

    expect(stdout).not.toContain("REACHED");
    expect(stdout).toContain("https-ip ECONNREFUSED");
    expect(stdout).toContain("net-host ECONNREFUSED");
    expect(stdout).toContain("fetch-host ECONNREFUSED");
    expect(stdout).toContain("fetch-invalid ENOTFOUND");
    expect(stdout).toContain("loopback 200");
    const failure = guard!.verify();
    await expect(failure).rejects.toThrow(/node 192\.0\.2\.1:443/u);
    await expect(failure).rejects.toThrow(/node probe\.example:443/u);
    await expect(failure).rejects.toThrow(/node fetch https:\/\/probe\.example\//u);
  });

  it("passes itself on to child processes such as the coach utility process", async () => {
    const child = `require("node:net").connect(443, "192.0.2.2").on("error", (error) => console.log("child", error.code))`;
    const stdout = await runGuarded(
      `console.log(require("node:child_process").execFileSync(process.execPath, ["-e", ${JSON.stringify(child)}], { encoding: "utf8" }))`,
    );

    expect(stdout).toContain("child ECONNREFUSED");
    await expect(guard!.verify()).rejects.toThrow(/node 192\.0\.2\.2:443/u);
  });

  it("records and refuses what Chromium sends through the proxy", async () => {
    directory = await mkdtemp(join(tmpdir(), "network-guard-"));
    guard = await startNetworkGuard(directory);
    const proxy = new URL(guard.arguments[0]!.replace("--proxy-server=", ""));
    const status = await new Promise<number | undefined>((done, failed) =>
      request({
        host: proxy.hostname,
        port: proxy.port,
        method: "CONNECT",
        path: "probe.example:443",
      })
        .on("connect", (response, socket) => {
          socket.destroy();
          done(response.statusCode);
        })
        .on("error", failed)
        .end(),
    );

    expect(status).toBe(403);
    await expect(guard.verify()).rejects.toThrow(/chromium probe\.example:443/u);
  });

  it("fails closed when the guard never loaded in an Electron main process", async () => {
    await runGuarded("process.exit(0)");

    await expect(guard!.verify()).rejects.toThrow(/did not load in the Electron main process/u);
  });
});

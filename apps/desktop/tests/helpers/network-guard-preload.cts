// Loaded with `--require` into every Node and Electron process a test app starts.
const { appendFileSync } = require("node:fs") as typeof import("node:fs");
const net = require("node:net") as typeof import("node:net");

interface Destination {
  readonly host: string;
  readonly port: unknown;
}

const log = process.env.ENDURAGENT_TEST_NETWORK_LOG;
const installed = Symbol.for("enduragent.test.networkGuard");
const processType = (process as { readonly type?: string }).type ?? "node";

function record(entry: Record<string, unknown>): void {
  if (log === undefined) return;
  appendFileSync(log, `${JSON.stringify({ pid: process.pid, processType, ...entry })}\n`);
}

function isLoopback(host: string): boolean {
  const name = host.replace(/^\[|\]$/gu, "").toLowerCase();
  return (
    name === "localhost" ||
    name.endsWith(".localhost") ||
    name === "::1" ||
    name === "::ffff:127.0.0.1" ||
    /^127\.\d+\.\d+\.\d+$/u.test(name)
  );
}

function destination(args: readonly unknown[]): Destination | undefined {
  const first: unknown = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first !== null && typeof first === "object") {
    const options = first as {
      readonly host?: unknown;
      readonly path?: unknown;
      readonly port?: unknown;
    };
    if (typeof options.path === "string" && options.path !== "") return undefined;
    return { host: String(options.host ?? "localhost"), port: options.port };
  }
  if (typeof first === "string" && !/^\d+$/u.test(first)) return undefined;
  return { host: typeof args[1] === "string" ? args[1] : "localhost", port: first };
}

const globals = globalThis as Record<symbol, unknown>;
if (log !== undefined && log !== "" && globals[installed] !== true) {
  globals[installed] = true;
  // Playwright drops NODE_OPTIONS, so the guard hands itself to every child process from here.
  const requireSelf = `--require ${JSON.stringify(__filename)}`;
  process.env.NODE_OPTIONS = [requireSelf, process.env.NODE_OPTIONS ?? ""].join(" ").trim();
  record({ kind: "loaded" });
  if (processType === "browser") {
    // Chromium on Linux downloads spellcheck dictionaries from Google; send it to a closed local port.
    const { app } = require("electron") as typeof import("electron");
    app.on("session-created", (session) =>
      session.setSpellCheckerDictionaryDownloadURL("http://127.0.0.1:9/"),
    );
  }
  // Sockets cannot see the path; fetch can, so it names the request before the socket refuses it.
  const fetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = URL.parse(input instanceof Request ? input.url : String(input));
    if (url !== null && !isLoopback(url.hostname) && !url.hostname.endsWith(".invalid")) {
      record({ kind: "request", url: `${url.origin}${url.pathname}` });
    }
    return fetch(input, init);
  };
  const connect = net.Socket.prototype.connect as (
    this: import("node:net").Socket,
    ...args: unknown[]
  ) => unknown;
  net.Socket.prototype.connect = function guardedConnect(
    this: import("node:net").Socket,
    ...args: unknown[]
  ) {
    const target = destination(args);
    if (target === undefined || isLoopback(target.host)) return connect.apply(this, args);
    const reserved = target.host.toLowerCase().endsWith(".invalid");
    if (!reserved) {
      const caller = new Error().stack?.split("\n").slice(2, 14).join("\n");
      record({ kind: "blocked", host: target.host, port: Number(target.port), caller });
    }
    const error = Object.assign(new Error(`network guard refused ${target.host}`), {
      code: reserved ? "ENOTFOUND" : "ECONNREFUSED",
    });
    process.nextTick(() => this.destroy(error));
    return this;
  } as typeof net.Socket.prototype.connect;
}

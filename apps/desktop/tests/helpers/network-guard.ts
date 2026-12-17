import { readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import type { _electron } from "@playwright/test";
import {
  containClaudeCli,
  writeClaudeCliStandIn,
  type ClaudeCliStandIn,
} from "./claude-cli-guard.js";

const preloadPath = resolve(import.meta.dirname, "network-guard-preload.cts");

export const CLOSED_MODEL_CATALOG_ENDPOINT = "http://127.0.0.1:9/models/v1/catalog.json";

export interface NetworkGuard {
  readonly environment: Readonly<Record<string, string>>;
  readonly nodeArguments: readonly string[];
  readonly arguments: readonly string[];
  readonly claudeCli: ClaudeCliStandIn;
  verify(): Promise<void>;
  close(): Promise<void>;
}

interface LogEntry {
  readonly kind: "loaded" | "blocked" | "request";
  readonly processType?: string;
  readonly host?: string;
  readonly port?: number;
  readonly url?: string;
}

function describe(entry: LogEntry): string | undefined {
  if (entry.kind === "blocked") return `${entry.processType} ${entry.host}:${entry.port}`;
  if (entry.kind === "request") return `${entry.processType} fetch ${entry.url}`;
  return undefined;
}

function refuseEverything(attempts: string[]): Server {
  const server = createServer((request, response) => {
    attempts.push(`chromium ${request.headers.host ?? request.url ?? "unknown"}`);
    response.writeHead(403).end();
  });
  server.on("connect", (request, socket) => {
    attempts.push(`chromium ${request.url ?? "unknown"}`);
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  return server;
}

async function readLog(path: string): Promise<LogEntry[]> {
  const text = await readFile(path, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as LogEntry);
}

type ElectronLaunchOptions = NonNullable<Parameters<typeof _electron.launch>[0]>;

export function guardedEnvironment(
  guard: NetworkGuard,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  return containClaudeCli({ ...env, ...guard.environment }, guard.claudeCli);
}

export function guardedLaunchOptions(
  guard: NetworkGuard,
  options: ElectronLaunchOptions,
): ElectronLaunchOptions {
  return {
    ...options,
    args: [...guard.nodeArguments, ...(options.args ?? []), ...guard.arguments],
    env: guardedEnvironment(guard, options.env),
  };
}

export async function startNetworkGuard(directory: string): Promise<NetworkGuard> {
  const logPath = join(directory, "network-guard.jsonl");
  await writeFile(logPath, "", { mode: 0o600 });
  const chromiumAttempts: string[] = [];
  const sentinel = refuseEverything(chromiumAttempts);
  await new Promise<void>((ready) => sentinel.listen(0, "127.0.0.1", ready));
  sentinel.unref();
  const { port } = sentinel.address() as AddressInfo;
  const claudeCli = await writeClaudeCliStandIn(directory);
  return {
    environment: {
      ENDURAGENT_TEST_NETWORK_LOG: logPath,
      ENDURAGENT_ACCEPTANCE_MODEL_CATALOG_ENDPOINT: CLOSED_MODEL_CATALOG_ENDPOINT,
    },
    nodeArguments: ["--require", preloadPath],
    arguments: [`--proxy-server=http://127.0.0.1:${port}`],
    claudeCli,
    async verify() {
      const entries = await readLog(logPath);
      const reached = [...entries.flatMap((entry) => describe(entry) ?? []), ...chromiumAttempts];
      if (reached.length > 0) {
        throw new Error(`The app tried to reach real hosts:\n${[...new Set(reached)].join("\n")}`);
      }
      if (!entries.some((entry) => entry.kind === "loaded" && entry.processType === "browser")) {
        throw new Error("The network guard did not load in the Electron main process.");
      }
    },
    close: () => new Promise<void>((closed) => sentinel.close(() => closed())),
  };
}

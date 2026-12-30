import { spawn as nodeSpawn } from "node:child_process";
import { win32 } from "node:path";

import {
  query as sdkQuery,
  type Options,
  type Query,
  type SDKMessage,
  type SDKResultMessage,
  type SDKUserMessage,
  type SpawnOptions as SdkSpawnOptions,
  type SpawnedProcess,
} from "@anthropic-ai/claude-agent-sdk";

import { buildChildEnv, readEnvironmentValue, type ClaudeCliRuntime } from "./env.js";
import {
  ClaudeCliWindowsMcpConfigError,
  ClaudeWorkingAreaError,
  normalizeClaudeCliError,
  unsafeWindowsCommandShimError,
  unsupportedWindowsExecutableError,
  windowsMcpConfigError,
} from "./errors.js";
import {
  createWindowsMcpConfigFile,
  safeWindowsCommandText,
  type WindowsMcpConfigFileSystemDeps,
} from "./windows-mcp-config-file.js";

export type { WindowsMcpConfigFileSystemDeps };

export type ClaudeCliPrompt = string | AsyncIterable<SDKUserMessage>;

export type SanitizedQueryOptions = Options & {
  env: NonNullable<Options["env"]>;
  pathToClaudeCodeExecutable: string;
  model: string;
};

const WINDOWS_MCP_CONFIG_FLAG = "--mcp-config";
const WINDOWS_MCP_CONFIG_PREFLIGHT = JSON.stringify({
  mcpServers: {
    "enduragent-readiness": { type: "stdio", command: "node" },
  },
});

function attachCleanupFailure(
  primary: unknown,
  cleanupFailure: ClaudeCliWindowsMcpConfigError,
): unknown {
  const carrier =
    (typeof primary === "object" && primary !== null) || typeof primary === "function";
  if (
    carrier &&
    Reflect.defineProperty(primary, "cleanupFailure", { configurable: true, value: cleanupFailure })
  ) {
    return primary;
  }
  return cleanupFailure;
}

interface PreparedWindowsCommandArguments {
  readonly args: readonly string[];
  readonly cleanup?: () => void;
}

function serializedMcpConfig(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
    const servers = (parsed as Record<string, unknown>).mcpServers;
    return (
      typeof servers === "object" &&
      servers !== null &&
      !Array.isArray(servers) &&
      Object.keys(servers).length > 0
    );
  } catch {
    return false;
  }
}

function prepareWindowsCommandArguments(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  fileSystem?: WindowsMcpConfigFileSystemDeps,
): PreparedWindowsCommandArguments {
  let inlineIndex = -1;
  let inlineContents: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === WINDOWS_MCP_CONFIG_FLAG) {
      const value = args[index + 1];
      if (value === undefined || inlineIndex !== -1) throw unsafeWindowsCommandShimError();
      if (safeWindowsCommandText(value)) {
        index += 1;
        continue;
      }
      if (!serializedMcpConfig(value)) throw unsafeWindowsCommandShimError();
      inlineIndex = index + 1;
      inlineContents = value;
      index += 1;
      continue;
    }
    if (!safeWindowsCommandText(argument)) {
      throw unsafeWindowsCommandShimError();
    }
  }
  if (inlineContents === undefined) return { args: [...args] };
  const file = createWindowsMcpConfigFile({
    contents: inlineContents,
    env,
    ...(fileSystem === undefined ? {} : { fileSystem }),
  });
  const transformed = [...args];
  transformed[inlineIndex] = file.commandPath;
  return { args: transformed, cleanup: file.cleanup };
}

export interface PreflightWindowsMcpConfigTransformInput {
  readonly binaryPath: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly fileSystem?: WindowsMcpConfigFileSystemDeps;
}

export function preflightWindowsMcpConfigTransform(
  input: PreflightWindowsMcpConfigTransformInput,
): void {
  const platform = input.platform ?? process.platform;
  if (platform !== "win32" || win32.extname(input.binaryPath).toLowerCase() !== ".cmd") return;
  buildClaudeCliSpawnInvocation({
    binaryPath: input.binaryPath,
    args: [],
    env: input.env,
    platform,
  });
  const prepared = prepareWindowsCommandArguments(
    [WINDOWS_MCP_CONFIG_FLAG, WINDOWS_MCP_CONFIG_PREFLIGHT],
    input.env,
    input.fileSystem,
  );
  try {
    buildClaudeCliSpawnInvocation({
      binaryPath: input.binaryPath,
      args: prepared.args,
      env: input.env,
      platform,
    });
  } catch (error) {
    try {
      prepared.cleanup?.();
    } catch (cleanupError) {
      throw attachCleanupFailure(
        error,
        cleanupError instanceof ClaudeCliWindowsMcpConfigError
          ? cleanupError
          : windowsMcpConfigError("cleanup"),
      );
    }
    throw error;
  }
  prepared.cleanup?.();
}

export interface ClaudeCliSpawnInvocation {
  readonly command: string;
  readonly args: readonly string[];
  readonly shell: false;
  readonly windowsHide: true;
  readonly windowsVerbatimArguments?: true;
}

export interface BuildClaudeCliSpawnInvocationInput {
  readonly binaryPath: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}

function directInvocation(binaryPath: string, args: readonly string[]): ClaudeCliSpawnInvocation {
  return {
    command: binaryPath,
    args: [...args],
    shell: false,
    windowsHide: true,
  };
}

function windowsCommandProcessor(env: NodeJS.ProcessEnv): string {
  const systemRoot = readEnvironmentValue(env, "SYSTEMROOT", "win32") ?? "C:\\Windows";
  if (!win32.isAbsolute(systemRoot) || !safeWindowsCommandText(systemRoot)) {
    throw unsafeWindowsCommandShimError();
  }
  return win32.join(systemRoot, "System32", "cmd.exe");
}

function quoteWindowsCommandArgument(argument: string): string {
  const trailingBackslashes = /\\+$/.exec(argument)?.[0] ?? "";
  return `"${argument}${trailingBackslashes}"`;
}

export function buildClaudeCliSpawnInvocation(
  input: BuildClaudeCliSpawnInvocationInput,
): ClaudeCliSpawnInvocation {
  const platform = input.platform ?? process.platform;
  if (platform !== "win32") return directInvocation(input.binaryPath, input.args);

  const extension = win32.extname(input.binaryPath).toLowerCase();
  if (extension === ".exe") return directInvocation(input.binaryPath, input.args);
  if (extension !== ".cmd") throw unsupportedWindowsExecutableError();
  if (
    !win32.isAbsolute(input.binaryPath) ||
    !safeWindowsCommandText(input.binaryPath) ||
    input.args.some((argument) => !safeWindowsCommandText(argument))
  ) {
    throw unsafeWindowsCommandShimError();
  }

  const commandLine = [
    `"${input.binaryPath}"`,
    ...input.args.map(quoteWindowsCommandArgument),
  ].join(" ");

  return {
    command: windowsCommandProcessor(input.env),
    args: ["/d", "/s", "/c", `"${commandLine}"`],
    shell: false,
    windowsHide: true,
    windowsVerbatimArguments: true,
  };
}

export interface SpawnClaudeCliProcessDeps {
  readonly platform?: NodeJS.Platform;
  readonly spawn?: typeof nodeSpawn;
  readonly windowsMcpConfigFileSystem?: WindowsMcpConfigFileSystemDeps;
  readonly onWindowsMcpConfigCleanup?: (cleanup: () => void) => void;
  readonly onWindowsMcpConfigCleanupFailure?: (error: ClaudeCliWindowsMcpConfigError) => void;
  readonly stderr?: (data: string) => void;
}

export function spawnClaudeCliProcess(
  options: SdkSpawnOptions,
  deps: SpawnClaudeCliProcessDeps = {},
): SpawnedProcess {
  if (options.cwd === undefined || options.cwd === "") {
    throw new ClaudeWorkingAreaError("spawn-check", "unavailable");
  }
  const platform = deps.platform ?? process.platform;
  let prepared: PreparedWindowsCommandArguments = { args: options.args };
  if (platform === "win32" && win32.extname(options.command).toLowerCase() === ".cmd") {
    buildClaudeCliSpawnInvocation({
      binaryPath: options.command,
      args: [],
      env: options.env,
      platform,
    });
    prepared = prepareWindowsCommandArguments(
      options.args,
      options.env,
      deps.windowsMcpConfigFileSystem,
    );
  }

  let invocation: ClaudeCliSpawnInvocation;
  try {
    invocation = buildClaudeCliSpawnInvocation({
      binaryPath: options.command,
      args: prepared.args,
      env: options.env,
      platform,
    });
  } catch (error) {
    try {
      prepared.cleanup?.();
    } catch (cleanupError) {
      throw attachCleanupFailure(
        error,
        cleanupError instanceof ClaudeCliWindowsMcpConfigError
          ? cleanupError
          : windowsMcpConfigError("cleanup"),
      );
    }
    throw error;
  }

  let child: SpawnedProcess;
  try {
    const launched = (deps.spawn ?? nodeSpawn)(invocation.command, [...invocation.args], {
      cwd: options.cwd,
      env: options.env,
      shell: invocation.shell,
      windowsHide: invocation.windowsHide,
      ...(invocation.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
      signal: options.signal,
      stdio: ["pipe", "pipe", "pipe"],
    });
    launched.stderr?.on("data", (chunk: Buffer) => deps.stderr?.(chunk.toString("utf8")));
    if (deps.stderr === undefined) launched.stderr?.resume();
    child = launched;
  } catch (error) {
    try {
      prepared.cleanup?.();
    } catch (cleanupError) {
      throw attachCleanupFailure(
        error,
        cleanupError instanceof ClaudeCliWindowsMcpConfigError
          ? cleanupError
          : windowsMcpConfigError("cleanup"),
      );
    }
    throw error;
  }

  if (prepared.cleanup !== undefined) {
    let cleaned = false;
    const cleanup = (): void => {
      if (cleaned) return;
      try {
        prepared.cleanup?.();
        cleaned = true;
      } catch (error) {
        deps.onWindowsMcpConfigCleanupFailure?.(
          error instanceof ClaudeCliWindowsMcpConfigError
            ? error
            : windowsMcpConfigError("cleanup"),
        );
      }
    };
    deps.onWindowsMcpConfigCleanup?.(cleanup);
    child.once("error", cleanup);
    child.once("exit", cleanup);
  }
  return child;
}

interface WindowsMcpConfigQueryState {
  cleanup?: () => void;
  cleanupFailure: ClaudeCliWindowsMcpConfigError | null;
}

const windowsMcpConfigQueryStates = new WeakMap<
  SanitizedQueryOptions,
  WindowsMcpConfigQueryState
>();

export interface BuildQueryOptionsInput {
  runtime: ClaudeCliRuntime;
  baseEnv: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  model: string;
  systemPrompt?: string;
  mcpServers?: Options["mcpServers"];
  tools?: string[];
  allowedTools?: string[];
  canUseTool?: Options["canUseTool"];
  hooks?: Options["hooks"];
  maxTurns?: number;
  resume?: string;
  sessionId?: string;
  cwd: string;
  assertWorkingArea: () => void;
  persistSession?: boolean;
  includePartialMessages?: boolean;
  abortController?: AbortController;
  stderr?: (data: string) => void;
  windowsMcpConfigFileSystem?: WindowsMcpConfigFileSystemDeps;
}

export function buildQueryOptions(input: BuildQueryOptionsInput): SanitizedQueryOptions {
  const platform = input.platform ?? process.platform;
  const binaryPath = input.runtime.binaryPath;
  if (binaryPath === undefined || binaryPath === "") {
    throw new Error("Claude CLI query options require an explicit resolved binary path.");
  }
  if (input.model === undefined || input.model === "") {
    throw new Error("Claude CLI query options require an explicit model.");
  }
  if (input.cwd === "") {
    throw new ClaudeWorkingAreaError("spawn-check", "unavailable");
  }
  if (input.resume !== undefined && input.sessionId !== undefined) {
    throw new Error("Claude CLI query options accept either resume or sessionId, not both.");
  }

  const env = {
    ...buildChildEnv(input.baseEnv, input.runtime, {
      platform,
      ...(input.home === undefined ? {} : { home: input.home }),
    }),
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  };

  buildClaudeCliSpawnInvocation({
    binaryPath,
    args: [],
    env,
    platform,
  });

  const options: SanitizedQueryOptions = {
    pathToClaudeCodeExecutable: binaryPath,
    model: input.model,
    env,
    strictMcpConfig: true,
    settingSources: [],
    verbatimPrompts: true,
    extraArgs: { "disable-slash-commands": null },
    mcpServers: input.mcpServers ?? {},
  };

  const windowsCommandShim =
    platform === "win32" && win32.extname(binaryPath).toLowerCase() === ".cmd";
  if (windowsCommandShim) {
    const state: WindowsMcpConfigQueryState = { cleanupFailure: null };
    windowsMcpConfigQueryStates.set(options, state);
  }
  options.spawnClaudeCodeProcess = (spawnOptions) => {
    if (spawnOptions.cwd !== input.cwd) {
      throw new ClaudeWorkingAreaError("spawn-check", "identity-changed");
    }
    input.assertWorkingArea();
    const state = windowsMcpConfigQueryStates.get(options);
    return spawnClaudeCliProcess(spawnOptions, {
      platform,
      stderr: input.stderr,
      ...(input.windowsMcpConfigFileSystem === undefined
        ? {}
        : { windowsMcpConfigFileSystem: input.windowsMcpConfigFileSystem }),
      ...(state === undefined
        ? {}
        : {
            onWindowsMcpConfigCleanup: (cleanup: () => void) => {
              state.cleanup = cleanup;
            },
            onWindowsMcpConfigCleanupFailure: (error: ClaudeCliWindowsMcpConfigError) => {
              state.cleanupFailure ??= error;
            },
          }),
    });
  };

  if (input.systemPrompt !== undefined) options.systemPrompt = input.systemPrompt;
  if (input.tools !== undefined) options.tools = input.tools;
  if (input.allowedTools !== undefined) options.allowedTools = input.allowedTools;
  if (input.canUseTool !== undefined) options.canUseTool = input.canUseTool;
  if (input.hooks !== undefined) options.hooks = input.hooks;
  if (input.maxTurns !== undefined) options.maxTurns = input.maxTurns;
  if (input.resume !== undefined) options.resume = input.resume;
  if (input.sessionId !== undefined) options.sessionId = input.sessionId;
  options.cwd = input.cwd;
  if (input.persistSession !== undefined) options.persistSession = input.persistSession;
  if (input.includePartialMessages !== undefined) {
    options.includePartialMessages = input.includePartialMessages;
  }
  if (input.abortController !== undefined) options.abortController = input.abortController;
  if (input.stderr !== undefined) options.stderr = input.stderr;

  return options;
}

export interface ClaudeCliGeneration {
  frames(): AsyncIterable<SDKMessage>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
  lastResult(): SDKResultMessage | null;
  iterationError(): unknown;
  cleanupError(): ClaudeCliWindowsMcpConfigError | null;
}

export interface StartGenerationDeps {
  query?: typeof sdkQuery;
}

export interface StartGenerationSpec {
  prompt: ClaudeCliPrompt;
  options: SanitizedQueryOptions;
}

export function startGeneration(
  spec: StartGenerationSpec,
  deps: StartGenerationDeps = {},
): ClaudeCliGeneration {
  const run = deps.query ?? sdkQuery;
  const active: Query = run({ prompt: spec.prompt, options: spec.options });
  const windowsMcpConfigState = windowsMcpConfigQueryStates.get(spec.options);

  let started = false;
  let closed = false;
  let result: SDKResultMessage | null = null;
  let caught: unknown = null;

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    try {
      await active.return(undefined);
    } catch (error) {
      caught ??= error;
    } finally {
      windowsMcpConfigState?.cleanup?.();
    }
  };

  const frames = async function* (): AsyncGenerator<SDKMessage, void> {
    if (started) {
      throw new Error("Claude CLI generation frames() may only be consumed once.");
    }
    started = true;
    let cleanupOnlyFailure: ClaudeCliWindowsMcpConfigError | null = null;
    try {
      for await (const message of active) {
        if (message.type === "result") result = message;
        yield message;
      }
    } catch (err) {
      caught = err;
      if (result === null) {
        throw normalizeClaudeCliError(err);
      }
    } finally {
      await close();
      if (
        result === null &&
        caught === null &&
        windowsMcpConfigState?.cleanupFailure !== null &&
        windowsMcpConfigState?.cleanupFailure !== undefined
      ) {
        caught = windowsMcpConfigState.cleanupFailure;
        cleanupOnlyFailure = windowsMcpConfigState.cleanupFailure;
      }
    }
    if (cleanupOnlyFailure !== null) throw cleanupOnlyFailure;
  };

  return {
    frames,
    interrupt: async (): Promise<void> => {
      if (closed) return;
      await active.interrupt();
    },
    close,
    lastResult: () => result,
    iterationError: () => caught,
    cleanupError: () => windowsMcpConfigState?.cleanupFailure ?? null,
  };
}

import { spawn } from "node:child_process";
import { connect, createServer } from "node:net";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createSecuritySmokeEnvironment,
  createSecuritySmokeLaunchEnvironment,
} from "../smoke/security-smoke-environment.mjs";
import {
  WINDOWS_PACKAGE_PRODUCT_NAME,
  WINDOWS_STORE_PACKAGE_OUTPUT_DIRECTORY,
} from "./windows-store-package-plan.mjs";

const APP_READY_TIMEOUT_MS = 30_000;
const COMMAND_TIMEOUT_MS = 120_000;
const CLEAN_EXIT_TIMEOUT_MS = 30_000;
const LISTENER_TIMEOUT_MS = 500;
const CLEANUP_GRACE_MS = 5_000;
const OUTPUT_CLOSE_AFTER_EXIT_MS = 2_000;
const DESKTOP_STARTUP_STAGE_PREFIX = "desktop-startup-stage ";
const DESKTOP_STARTUP_REFUSAL_PREFIX = "desktop-startup-refusal ";
const DESKTOP_DAEMON_OWNERSHIP_REFUSAL_PREFIX = "desktop-daemon-ownership-refusal ";
const DESKTOP_STARTUP_FAILURE_PREFIXES = Object.freeze([
  "desktop startup failed",
  "App threw an error during load",
]);
const SAFE_STARTUP_WORD = /^(?=.{1,64}$)[a-z]+(?:-[a-z]+)*$/u;
const STORE_BINDING_PROBE_ARGUMENT = "--desktop-windows-store-binding-probe";
const STORE_BINDING_PROBE_PREFIX = "ENDURAGENT_WINDOWS_STORE_BINDING_PROBE ";
const SECURITY_SMOKE_STAGE_PREFIX = "DESKTOP_SECURITY_STAGE ";
const SECURITY_SMOKE_PRIMARY_SECOND_INSTANCE = "DESKTOP_SECURITY_PRIMARY_SECOND_INSTANCE";
const SECURITY_SMOKE_PRIMARY_SECOND_INSTANCE_FAILURE =
  "DESKTOP_SECURITY_PRIMARY_SECOND_INSTANCE_FAILURE";
const SECOND_LAUNCH_EVIDENCE_TIMEOUT =
  "packaged Windows primary second-instance acknowledgment timed out";
const SAFE_PROCESS_SIGNALS = new Set([
  "SIGABRT",
  "SIGALRM",
  "SIGBUS",
  "SIGCHLD",
  "SIGCONT",
  "SIGFPE",
  "SIGHUP",
  "SIGILL",
  "SIGINFO",
  "SIGINT",
  "SIGIO",
  "SIGIOT",
  "SIGKILL",
  "SIGLOST",
  "SIGPIPE",
  "SIGPOLL",
  "SIGPROF",
  "SIGPWR",
  "SIGQUIT",
  "SIGSEGV",
  "SIGSTKFLT",
  "SIGSTOP",
  "SIGSYS",
  "SIGTERM",
  "SIGTRAP",
  "SIGTSTP",
  "SIGTTIN",
  "SIGTTOU",
  "SIGURG",
  "SIGUSR1",
  "SIGUSR2",
  "SIGVTALRM",
  "SIGWINCH",
  "SIGXCPU",
  "SIGXFSZ",
]);
export const SECURITY_SMOKE_SHUTDOWN_STAGES = Object.freeze([
  "stdin-accepted",
  "residency-closed",
  "ipc-closed",
  "telegram-power-closed",
  "telegram-coordinator-closed",
  "daemon-closed",
  "exit-requested",
]);
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(scriptDirectory, "..");
const repositoryRoot = resolve(desktopRoot, "../..");
const cliEntry = join(repositoryRoot, "packages/coach/dist/enduragent.js");

function checked(condition, message) {
  if (!condition) throw new Error(message);
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

export function createWindowsSecurityControlPipeName(candidate) {
  checked(
    typeof candidate === "string" && /^[A-Za-z0-9-]{1,64}$/u.test(candidate),
    "packaged Windows control pipe candidate was invalid",
  );
  return String.raw`\\.\pipe\enduragent-w17-${candidate}`;
}

export async function createWindowsSecurityControlPipe(pipeName, create = createServer) {
  let accepted;
  let resolveConnection;
  let rejectConnection;
  let connectionSettled = false;
  let serverClose;
  const connection = new Promise((resolve, reject) => {
    resolveConnection = resolve;
    rejectConnection = reject;
  });
  let server;
  const stopServer = () => {
    serverClose ??= new Promise((resolveClose, rejectClose) => {
      if (!server.listening) {
        resolveClose();
        return;
      }
      server.close((error) => {
        if (error) rejectClose(error);
        else resolveClose();
      });
    });
    return serverClose;
  };
  try {
    server = create((socket) => {
      if (accepted !== undefined) {
        socket.destroy();
        return;
      }
      accepted = socket;
      connectionSettled = true;
      resolveConnection(socket);
      void Promise.allSettled([stopServer()]);
    });
    await new Promise((resolveListen, rejectListen) => {
      const fail = () => {
        server.removeListener("listening", ready);
        rejectListen(new Error("packaged Windows control pipe setup failed"));
      };
      const ready = () => {
        server.removeListener("error", fail);
        resolveListen();
      };
      server.once("error", fail);
      server.once("listening", ready);
      server.listen(pipeName);
    });
  } catch {
    accepted?.destroy();
    await Promise.allSettled([stopServer()]);
    throw new Error("packaged Windows control pipe setup failed");
  }
  const failConnection = () => {
    if (connectionSettled) return;
    connectionSettled = true;
    rejectConnection(new Error("packaged Windows control pipe connection failed"));
  };
  server.once("error", failConnection);
  return Object.freeze({
    connection,
    async close() {
      server.removeListener("error", failConnection);
      if (!connectionSettled) failConnection();
      accepted?.destroy();
      try {
        await stopServer();
      } catch {
        throw new Error("packaged Windows control pipe cleanup failed");
      }
    },
  });
}

function capture(
  file,
  args,
  options = {},
  deadline = performance.now() + COMMAND_TIMEOUT_MS,
  timeoutMessage = "packaged self-test command timed out",
) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const timer = setTimeout(
      () => {
        child.kill("SIGKILL");
        rejectRun(new Error(timeoutMessage));
      },
      Math.max(0, deadline - performance.now()),
    );
    child.once("error", () => {
      clearTimeout(timer);
      rejectRun(new Error("packaged self-test command process failed"));
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      resolveRun({ code, signal, stdout, stderr });
    });
  });
}

export function observeProcessExit(child) {
  return new Promise((resolveExit, rejectExit) => {
    child.once("error", () =>
      rejectExit(new Error("packaged application process observation failed")),
    );
    child.once("exit", (code, signal) => resolveExit({ code, signal }));
  });
}

function destroyProcessStdio(child) {
  child.stdin?.destroy();
  child.stdout?.destroy();
  child.stderr?.destroy();
}

export async function removeWindowsScratch(path, remove = rm) {
  try {
    await remove(path, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  } catch {
    throw new Error("packaged Windows scratch cleanup failed");
  }
}

export function throwPackagedCompletionFailures(bodyFailure, cleanupFailures) {
  const cleanupErrors = cleanupFailures.map(
    (stage) => new Error(`packaged Windows ${stage} cleanup failed`),
  );
  if (bodyFailure !== undefined && cleanupErrors.length > 0) {
    throw new AggregateError(
      [bodyFailure, ...cleanupErrors],
      "packaged Windows verification and cleanup failed",
    );
  }
  if (bodyFailure !== undefined) throw bodyFailure;
  if (cleanupErrors.length === 1) throw cleanupErrors[0];
  if (cleanupErrors.length > 1) {
    throw new AggregateError(cleanupErrors, "packaged Windows cleanup failed");
  }
}

export function createSecuritySmokeStageObserver() {
  let pending = "";
  let stageIndex = -1;
  let lastStage = "none";
  let invalid = false;
  let resolveFailure;
  let resolveTerminal;
  const failure = new Promise((resolve) => {
    resolveFailure = resolve;
  });
  const terminal = new Promise((resolve) => {
    resolveTerminal = resolve;
  });
  const fail = () => {
    if (invalid) return;
    invalid = true;
    resolveFailure(new Error("packaged Windows shutdown stage evidence was invalid"));
  };
  return Object.freeze({
    write(chunk) {
      if (invalid) return;
      pending += String(chunk);
      const lines = pending.split(/\r?\n/u);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith(SECURITY_SMOKE_STAGE_PREFIX)) continue;
        const stage = line.slice(SECURITY_SMOKE_STAGE_PREFIX.length);
        const nextIndex = stageIndex + 1;
        if (stage !== SECURITY_SMOKE_SHUTDOWN_STAGES[nextIndex]) {
          fail();
          return;
        }
        stageIndex = nextIndex;
        lastStage = stage;
        if (stage === "exit-requested") resolveTerminal(stage);
      }
    },
    lastStage: () => lastStage,
    failure,
    terminal,
  });
}

function safeStartupWord(value) {
  return SAFE_STARTUP_WORD.test(value) ? value : "unknown";
}

export function createDesktopStartupObserver() {
  let pending = "";
  let lastStage = "none";
  let refusal = "none";
  let failureReported = false;
  return Object.freeze({
    write(chunk) {
      pending += String(chunk);
      const lines = pending.split(/\r?\n/u);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith(DESKTOP_STARTUP_STAGE_PREFIX)) {
          lastStage = safeStartupWord(line.slice(DESKTOP_STARTUP_STAGE_PREFIX.length));
        } else if (line.startsWith(DESKTOP_STARTUP_REFUSAL_PREFIX)) {
          refusal = safeStartupWord(line.slice(DESKTOP_STARTUP_REFUSAL_PREFIX.length));
        } else if (line.startsWith(DESKTOP_DAEMON_OWNERSHIP_REFUSAL_PREFIX)) {
          const ownership = safeStartupWord(
            line.slice(DESKTOP_DAEMON_OWNERSHIP_REFUSAL_PREFIX.length),
          );
          refusal = ownership === "unknown" ? ownership : `daemon-ownership-${ownership}`;
        } else if (DESKTOP_STARTUP_FAILURE_PREFIXES.some((prefix) => line.startsWith(prefix))) {
          failureReported = true;
        }
      }
    },
    describe: () =>
      `last startup stage=${lastStage}; startup refusal=${refusal}; startup failure reported=${failureReported ? "yes" : "no"}`,
  });
}

export function waitForPackagedApplicationReady(input) {
  const state = input.state ?? "ready";
  const startedAt = performance.now();
  let timer;
  const ready = new Promise((resolveReady, rejectReady) => {
    timer = setTimeout(
      () =>
        rejectReady(
          new Error(
            `packaged Windows application was not ${state} within ${input.timeoutMs} ms; process still running; ${input.startup.describe()}`,
          ),
        ),
      input.timeoutMs,
    );
    input.frame.then(resolveReady, rejectReady);
    input.exited.then(async (result) => {
      const elapsedMs = Math.round(performance.now() - startedAt);
      clearTimeout(timer);
      let outputCap;
      await Promise.race([
        input.outputClosed,
        new Promise((resolveCap) => {
          outputCap = setTimeout(resolveCap, OUTPUT_CLOSE_AFTER_EXIT_MS);
        }),
      ]);
      clearTimeout(outputCap);
      rejectReady(
        new Error(
          `packaged Windows application exited before it was ${state} after ${elapsedMs} ms; ${formatSafeProcessTerminal(result)}; ${input.startup.describe()}`,
        ),
      );
    }, rejectReady);
  });
  return ready.finally(() => clearTimeout(timer));
}

export function createPrimarySecondInstanceObserver() {
  let pending = "";
  let acknowledged = false;
  let invalid = false;
  let resolveAcknowledged;
  let resolveFailure;
  const acknowledgment = new Promise((resolve) => {
    resolveAcknowledged = resolve;
  });
  const failure = new Promise((resolve) => {
    resolveFailure = resolve;
  });
  const fail = () => {
    if (invalid) return;
    invalid = true;
    resolveFailure(new Error("packaged Windows primary second-instance evidence was invalid"));
  };
  return Object.freeze({
    write(chunk) {
      if (invalid) return;
      pending += String(chunk);
      const lines = pending.split(/\r?\n/u);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.includes(SECURITY_SMOKE_PRIMARY_SECOND_INSTANCE)) continue;
        if (line !== SECURITY_SMOKE_PRIMARY_SECOND_INSTANCE || acknowledged) {
          fail();
          return;
        }
        acknowledged = true;
        resolveAcknowledged();
      }
    },
    isAcknowledged: () => acknowledged,
    acknowledgment,
    failure,
  });
}

export function createPrimaryAcknowledgmentFailureObserver() {
  let pending = "";
  let resolveFailure;
  const failure = new Promise((resolve) => {
    resolveFailure = resolve;
  });
  return Object.freeze({
    write(chunk) {
      pending += String(chunk);
      const lines = pending.split(/\r?\n/u);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (line === SECURITY_SMOKE_PRIMARY_SECOND_INSTANCE_FAILURE) {
          resolveFailure(new Error("packaged Windows primary acknowledgment write failed"));
        }
      }
    },
    failure,
  });
}

export function formatSafeProcessTerminal(result) {
  const code = Number.isSafeInteger(result.code) ? String(result.code) : "unknown";
  const signal =
    result.signal === null
      ? "none"
      : SAFE_PROCESS_SIGNALS.has(result.signal)
        ? result.signal
        : "unknown";
  return `code=${code}; signal=${signal}`;
}

export async function waitForPackagedSecondLaunchEvidence(input) {
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(
      () => resolve({ type: "timeout" }),
      Math.max(0, input.deadline - performance.now()),
    );
  });
  try {
    const outcome = await Promise.race([
      Promise.all([input.second, input.primaryAcknowledgment]).then(([second]) => ({
        type: "second",
        second,
      })),
      input.primaryAcknowledgmentEvidenceFailure.then((error) => ({
        type: "evidence-failure",
        error,
      })),
      input.primaryAcknowledgmentWriteFailure.then((error) => ({
        type: "write-failure",
        error,
      })),
      input.primaryExited.then((result) => ({ type: "primary-exit", result })),
      deadline,
    ]);
    if (outcome.type === "timeout") throw new Error(SECOND_LAUNCH_EVIDENCE_TIMEOUT);
    if (outcome.type === "write-failure") {
      throw new Error("packaged Windows primary acknowledgment write failed");
    }
    if (outcome.type === "evidence-failure") {
      throw new Error("packaged Windows primary second-instance evidence was invalid");
    }
    if (outcome.type === "primary-exit") {
      const terminal = formatSafeProcessTerminal(outcome.result);
      const acknowledgment = input.primaryAcknowledged() ? "present" : "absent";
      if (outcome.result.code === 2 && outcome.result.signal === null) {
        throw new Error(
          `packaged Windows primary was terminated during second launch; ${terminal}; ack=${acknowledgment}`,
        );
      }
      throw new Error(
        `packaged Windows primary exited during second launch; ${terminal}; ack=${acknowledgment}`,
      );
    }
    return outcome.second;
  } finally {
    clearTimeout(timer);
  }
}

export function requestPackagedShutdown(input) {
  if (input === null || input === undefined || input.destroyed || input.writable === false) {
    return Promise.reject(new Error("packaged Windows shutdown input was unavailable"));
  }
  return new Promise((resolveRequest, rejectRequest) => {
    let settled = false;
    const cleanup = () => input.removeListener("error", fail);
    const fail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectRequest(new Error("packaged Windows shutdown request failed"));
    };
    input.once("error", fail);
    try {
      input.end("shutdown\n", (error) => {
        if (settled) return;
        if (error) {
          fail();
          return;
        }
        settled = true;
        cleanup();
        resolveRequest();
      });
    } catch {
      fail();
    }
  });
}

function launchApplication(executable, args, environment) {
  const child = spawn(executable, args, {
    cwd: dirname(executable),
    env: environment,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let pending = "";
  let resolveFrame;
  let rejectFrame;
  const stages = createSecuritySmokeStageObserver();
  const startup = createDesktopStartupObserver();
  const primarySecondInstance = createPrimarySecondInstanceObserver();
  const primaryAcknowledgmentFailure = createPrimaryAcknowledgmentFailureObserver();
  const frame = new Promise((resolvePromise, rejectPromise) => {
    resolveFrame = resolvePromise;
    rejectFrame = rejectPromise;
  });
  child.stdout.on("data", (chunk) => {
    const text = String(chunk);
    stages.write(text);
    primarySecondInstance.write(text);
    stdout += text;
    pending += text;
    const lines = pending.split(/\r?\n/u);
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("DESKTOP_SECURITY_READY ")) continue;
      try {
        resolveFrame(JSON.parse(line.slice("DESKTOP_SECURITY_READY ".length)));
      } catch {
        rejectFrame(new Error("packaged Windows readiness frame was invalid"));
      }
    }
  });
  child.stderr.on("data", (chunk) => {
    const text = String(chunk);
    primaryAcknowledgmentFailure.write(text);
    startup.write(text);
    stderr += text;
  });
  const exited = observeProcessExit(child);
  const outputClosed = new Promise((resolveClosed) => child.once("close", resolveClosed));
  const ready = waitForPackagedApplicationReady({
    frame,
    exited,
    outputClosed,
    startup,
    timeoutMs: APP_READY_TIMEOUT_MS,
  });
  return {
    child,
    ready,
    exited,
    outputClosed,
    startup,
    stages,
    primarySecondInstance,
    primaryAcknowledgmentFailure,
    output: () => ({ stdout, stderr }),
  };
}

export function selfTestFailureCode(stdout) {
  try {
    const code = JSON.parse(stdout).error.code;
    return /^[A-Z_]{1,64}$/u.test(code) ? code : "unknown";
  } catch {
    return "unknown";
  }
}

function parseSingleJsonLine(result, label) {
  checked(
    result.code === 0 && result.signal === null,
    `${label} exited unsuccessfully; error=${selfTestFailureCode(result.stdout)}`,
  );
  checked(result.stderr === "", `${label} wrote an error stream`);
  const lines = result.stdout.split(/\r?\n/u).filter((line) => line.length > 0);
  checked(lines.length === 1 && result.stdout.endsWith("\n"), `${label} output was not one line`);
  try {
    return JSON.parse(lines[0]);
  } catch {
    throw new Error(`${label} output was invalid`);
  }
}

export function validateReadyFrame(value) {
  checked(value !== null && typeof value === "object", "packaged readiness was invalid");
  checked(value.url === "enduragent://app/index.html", "packaged renderer URL was invalid");
  checked(typeof value.rpcUrl === "string", "packaged readiness omitted the RPC address");
  const rpc = new URL(value.rpcUrl);
  checked(
    rpc.protocol === "ws:" && ["127.0.0.1", "localhost", "[::1]"].includes(rpc.hostname),
    "packaged RPC address was not loopback",
  );
  for (const field of [
    "hasSingleInstanceLock",
    "visibleForSecondLaunch",
    "noNodeGlobals",
    "rpcConnected",
    "blockedOffPort",
    "credentialStatusesMetadataOnly",
    "tokenAbsentInRendererSurfaces",
  ]) {
    checked(value[field] === true, `packaged security assertion failed at ${field}`);
  }
  checked(
    value.rendererSurface === "app" || value.rendererSurface === "setup-card",
    "packaged renderer surface was invalid",
  );
  checked(
    Array.isArray(value.bridgeKeys) && value.bridgeKeys.length > 0,
    "preload bridge was absent",
  );
  return value;
}

export function parseStoreBindingReport(result) {
  checked(
    result.code === 0 && result.signal === null,
    `packaged Windows Store module check stopped; ${formatSafeProcessTerminal(result)}`,
  );
  const lines = result.stdout
    .split(/\r?\n/u)
    .filter((line) => line.startsWith(STORE_BINDING_PROBE_PREFIX));
  checked(lines.length === 1, "packaged Windows Store module check gave no single report");
  try {
    return JSON.parse(lines[0].slice(STORE_BINDING_PROBE_PREFIX.length));
  } catch {
    throw new Error("packaged Windows Store module report was invalid");
  }
}

function answeredByWindows(answer, isValue) {
  if (answer?.status === "completed") return isValue(answer.value);
  return answer?.status === "failed" && /^0x[0-9A-F]{8}$/u.test(answer.hresult);
}

export function validateStoreBindingReport(report, identityName) {
  const evidence = JSON.stringify(report);
  const require = (condition, message) => checked(condition, `${message}: ${evidence}`);
  const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
  require(report?.binding === "available", "packaged Windows Store module did not load");
  require(identityName === undefined ||
    report.packageIdentity === true, "Windows Store module ran without the package identity");
  require(answeredByWindows(report.canSilentlyDownload, (value) => typeof value === "boolean") &&
    answeredByWindows(report.updates, isCount), "Windows Store module gave no answer in time");
  require(report.canceledUpdates?.status === "canceled" ||
    answeredByWindows(
      report.canceledUpdates,
      isCount,
    ), "Windows Store module did not end a canceled call");
  require(report.registerRestart?.status === "completed" &&
    report.unregisterRestart?.status ===
      "completed", "Windows did not accept and remove the restart registration");
  return report;
}

async function readPackageIdentityName(executable) {
  let manifest;
  try {
    manifest = await readFile(join(dirname(executable), "..", "AppxManifest.xml"), "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return undefined;
    throw error;
  }
  const name = /<Identity\b[^>]*\sName="([^"]+)"/u.exec(manifest)?.[1];
  checked(name !== undefined, "Store package identity was unreadable");
  return name;
}

export function requireRunningPrimaryBeforeSecondLaunch(child) {
  checked(
    child.exitCode === null && child.signalCode === null,
    "packaged Windows primary exited before second launch",
  );
}

export function validateSelfTestTerminal(value) {
  checked(value !== null && typeof value === "object", "self-test terminal was invalid");
  checked(value.type === "self-test-terminal" && value.ok === true, "packaged self-test failed");
  checked(value.runtime?.electron === "44.9.1", "packaged Electron version was unexpected");
  checked(
    typeof value.runtime?.node === "string" && Number(value.runtime.node.split(".")[0]) >= 24,
    "packaged Node version was unexpected",
  );
  const suites = value.suites;
  checked(
    suites !== null &&
      typeof suites === "object" &&
      !Array.isArray(suites) &&
      JSON.stringify(Object.keys(suites).sort()) === JSON.stringify(["differential", "parity"]),
    "packaged self-test suites were invalid",
  );
  for (const name of ["parity", "differential"]) {
    const suite = suites[name];
    checked(
      suite !== null &&
        typeof suite === "object" &&
        !Array.isArray(suite) &&
        JSON.stringify(Object.keys(suite).sort()) === JSON.stringify(["cases", "passed"]) &&
        Number.isSafeInteger(suite.cases) &&
        suite.cases > 0,
      "packaged self-test suite counts were invalid",
    );
    checked(suite.passed === suite.cases, "packaged self-test suites did not pass");
  }
  return value;
}

export function validatePackagedSecondLaunch(result, privateValues) {
  const output = `${result.stdout}${result.stderr}`;
  checked(
    !output.includes("DESKTOP_SECURITY_READY"),
    "packaged second launch emitted a readiness marker",
  );
  checked(
    privateValues.every((value) => value.length > 0 && !output.includes(value)),
    "packaged second launch output exposed private data",
  );
  const marker = "DESKTOP_SECURITY_SECOND_INSTANCE";
  const stdoutOccurrences = result.stdout.split(marker).length - 1;
  const stderrOccurrences = result.stderr.split(marker).length - 1;
  const framedStdoutOccurrences = [
    ...result.stdout.matchAll(/(?:^|\n)DESKTOP_SECURITY_SECOND_INSTANCE\n/gu),
  ].length;
  const markerState =
    stdoutOccurrences === 0 && stderrOccurrences === 0
      ? "absent"
      : stdoutOccurrences === 1 && stderrOccurrences === 0 && framedStdoutOccurrences === 1
        ? "present"
        : "invalid";
  if (result.code === 0 && result.signal === null && markerState === "present") return result;
  throw new Error(
    `packaged second launch failed; ${formatSafeProcessTerminal(result)}; marker=${markerState}`,
  );
}

function listenerClosed(url) {
  const target = new URL(url);
  return new Promise((resolveClosed) => {
    const socket = connect({ host: target.hostname, port: Number(target.port) });
    const timer = setTimeout(() => {
      socket.destroy();
      resolveClosed(false);
    }, LISTENER_TIMEOUT_MS);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolveClosed(false);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      resolveClosed(true);
    });
  });
}

export async function waitForPackagedApplicationExit(
  running,
  timeoutMilliseconds = CLEAN_EXIT_TIMEOUT_MS,
) {
  let timeout;
  const deadline = new Promise((resolveTimeout) => {
    timeout = setTimeout(() => resolveTimeout({ type: "timeout" }), timeoutMilliseconds);
  });
  try {
    const outcome = await Promise.race([
      Promise.all([
        requestPackagedShutdown(running.shutdownInput ?? running.child.stdin),
        running.stages.terminal,
        running.exited,
      ]).then(([, , result]) => ({ type: "exit", result })),
      running.stages.failure.then((error) => ({ type: "failure", error })),
      deadline,
    ]);
    if (outcome.type === "failure") throw outcome.error;
    if (outcome.type === "timeout") {
      throw new Error(
        `packaged Windows application did not stop cleanly; last stage=${running.stages.lastStage()}`,
      );
    }
    checked(
      running.stages.lastStage() === "exit-requested",
      `packaged Windows shutdown evidence was incomplete; last stage=${running.stages.lastStage()}`,
    );
    return outcome.result;
  } finally {
    clearTimeout(timeout);
  }
}

async function waitForCleanExit(running, rpcUrl) {
  const outcome = await waitForPackagedApplicationExit(running);
  destroyProcessStdio(running.child);
  checked(
    outcome.code === 0 && outcome.signal === null,
    "packaged Windows application exited unsuccessfully",
  );
  const deadline = performance.now() + CLEAN_EXIT_TIMEOUT_MS;
  while (performance.now() < deadline) {
    if (await listenerClosed(rpcUrl)) return;
    await delay(LISTENER_TIMEOUT_MS);
  }
  throw new Error("packaged Windows RPC listener remained active");
}

export async function runWindowsPackagedSelfTest(input = {}) {
  checked(process.platform === "win32", "packaged Windows self-test requires Windows");
  checked(process.arch === "x64", "packaged Windows self-test requires x64 Node");
  const executable =
    input.executable ??
    join(
      desktopRoot,
      WINDOWS_STORE_PACKAGE_OUTPUT_DIRECTORY,
      "win-unpacked",
      `${WINDOWS_PACKAGE_PRODUCT_NAME}.exe`,
    );
  checked(
    typeof executable === "string" && resolve(executable) === executable,
    "executable must be absolute",
  );
  const base = await realpath(tmpdir());
  const scratch = await mkdtemp(join(base, "eaw-"));
  const security = createSecuritySmokeEnvironment(scratch);
  const localAppData = join(scratch, "local-app-data");
  const windowsUserData = join(localAppData, "Enduragent");
  const launchEnvironment = {
    ...createSecuritySmokeLaunchEnvironment(process.env, security, process.platform),
    ENDURAGENT_ACCEPTANCE_HIDDEN: "1",
    LOCALAPPDATA: localAppData,
    USERPROFILE: security.operatorHome,
  };
  let running;
  let controlPipe;
  let bodyFailure;
  let result;
  try {
    await Promise.all([
      mkdir(security.configDirectory, { recursive: true }),
      mkdir(security.operatorHome, { recursive: true }),
      mkdir(security.electronUserData, { recursive: true }),
      mkdir(localAppData, { recursive: true }),
      mkdir(windowsUserData, { recursive: true }),
    ]);
    await writeFile(
      join(security.configDirectory, "config.yaml"),
      [
        "data_source: store",
        `data_dir: ${JSON.stringify(security.athleteHome)}`,
        "llm:",
        "  provider: anthropic",
        "  model: synthetic",
        "  api_key: synthetic",
        "intervals:",
        "  api_key: ''",
        "  athlete_id: '0'",
        "session:",
        "  timezone: UTC",
        "",
      ].join("\n"),
    );
    const controlPipeName = createWindowsSecurityControlPipeName(basename(scratch));
    controlPipe = await createWindowsSecurityControlPipe(controlPipeName);
    const launchArguments = [
      "--desktop-security-smoke",
      `--desktop-security-output=${security.screenshotPath}`,
      `--desktop-security-control-pipe=${controlPipeName}`,
    ];
    running = launchApplication(executable, launchArguments, launchEnvironment);
    const [readyValue, shutdownInput] = await waitForPackagedApplicationReady({
      frame: Promise.all([running.ready, controlPipe.connection]),
      exited: running.exited,
      outputClosed: running.outputClosed,
      startup: running.startup,
      timeoutMs: APP_READY_TIMEOUT_MS,
      state: "connected to its control pipe",
    });
    running.shutdownInput = shutdownInput;
    const ready = validateReadyFrame(readyValue);
    const token = (await readFile(join(security.configDirectory, "daemon.token"), "utf8")).trim();
    requireRunningPrimaryBeforeSecondLaunch(running.child);
    const secondDeadline = performance.now() + COMMAND_TIMEOUT_MS;
    const second = await waitForPackagedSecondLaunchEvidence({
      second: capture(
        executable,
        launchArguments,
        {
          cwd: dirname(executable),
          env: launchEnvironment,
        },
        secondDeadline,
        SECOND_LAUNCH_EVIDENCE_TIMEOUT,
      ),
      primaryAcknowledgment: running.primarySecondInstance.acknowledgment,
      primaryAcknowledgmentEvidenceFailure: running.primarySecondInstance.failure,
      primaryAcknowledgmentWriteFailure: running.primaryAcknowledgmentFailure.failure,
      primaryAcknowledged: running.primarySecondInstance.isAcknowledged,
      primaryExited: running.exited,
      deadline: secondDeadline,
    });
    validatePackagedSecondLaunch(second, [security.athleteHome, token, controlPipeName]);
    const command = await capture(
      process.execPath,
      ["--disable-warning=ExperimentalWarning", cliEntry, "self-test"],
      { cwd: repositoryRoot, env: launchEnvironment },
    );
    const terminal = validateSelfTestTerminal(parseSingleJsonLine(command, "self-test"));
    checked(
      !command.stdout.includes(token) && !command.stdout.includes(security.athleteHome),
      "self-test output exposed private data",
    );
    await waitForCleanExit(running, ready.rpcUrl);
    const storeBinding = validateStoreBindingReport(
      parseStoreBindingReport(
        await capture(executable, [STORE_BINDING_PROBE_ARGUMENT], {
          cwd: dirname(executable),
          env: launchEnvironment,
        }),
      ),
      await readPackageIdentityName(executable),
    );
    result = Object.freeze({
      successExit: 0,
      secondLaunchExit: 0,
      suites: terminal.suites,
      storeBinding,
    });
  } catch (error) {
    bodyFailure = error;
  }
  const cleanupFailures = [];
  if (running !== undefined) {
    try {
      try {
        const settled = await Promise.race([
          running.exited.then(() => true),
          delay(CLEANUP_GRACE_MS).then(() => false),
        ]);
        if (!settled) {
          running.child.kill("SIGKILL");
          await running.exited;
        }
      } finally {
        destroyProcessStdio(running.child);
      }
    } catch {
      cleanupFailures.push("process");
    }
  }
  if (controlPipe !== undefined) {
    try {
      await controlPipe.close();
    } catch {
      cleanupFailures.push("control-pipe");
    }
  }
  try {
    await removeWindowsScratch(scratch);
  } catch {
    cleanupFailures.push("scratch");
  }
  throwPackagedCompletionFailures(bodyFailure, cleanupFailures);
  return result;
}

async function main() {
  checked(
    process.argv.length === 2 || (process.argv.length === 4 && process.argv[2] === "--executable"),
    "arguments are not supported",
  );
  const result = await runWindowsPackagedSelfTest({
    executable: process.argv.length === 4 ? resolve(process.argv[3]) : undefined,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

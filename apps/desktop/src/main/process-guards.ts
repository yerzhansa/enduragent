const BROKEN_STDIO_ERROR_CODES = new Set(["EPIPE", "EIO", "ERR_STREAM_DESTROYED"]);

export interface DesktopStdioErrorStream {
  on(event: "error", listener: (error: NodeJS.ErrnoException) => void): unknown;
}

export interface DesktopParentStdinSource {
  readonly destroyed: boolean;
  readonly readable: boolean;
  once(event: "end" | "close" | "error", listener: () => void): unknown;
  resume(): unknown;
  unref?: () => unknown;
}

export function installDesktopStdioErrorGuard(
  streams: readonly (DesktopStdioErrorStream | undefined)[] = [process.stdout, process.stderr],
): void {
  for (const stream of streams) {
    if (stream === undefined) continue;
    stream.on("error", (error) => {
      if (typeof error?.code === "string" && BROKEN_STDIO_ERROR_CODES.has(error.code)) return;
      throw error;
    });
  }
}

export function installDesktopParentStdinExitGuard(input: {
  readonly enabled: boolean;
  readonly stdin: DesktopParentStdinSource | undefined;
  readonly exit: (code: number) => void;
}): void {
  if (!input.enabled || input.stdin === undefined) return;
  let exited = false;
  const exitOnce = (): void => {
    if (exited) return;
    exited = true;
    input.exit(0);
  };
  if (input.stdin.destroyed || !input.stdin.readable) {
    exitOnce();
    return;
  }
  input.stdin.once("end", exitOnce);
  input.stdin.once("close", exitOnce);
  input.stdin.once("error", exitOnce);
  input.stdin.resume();
  input.stdin.unref?.();
}

export function installDesktopProcessGuards(input: {
  readonly env?: NodeJS.ProcessEnv;
  readonly argv?: readonly string[];
  readonly stdout?: DesktopStdioErrorStream;
  readonly stderr?: DesktopStdioErrorStream;
  readonly stdin?: DesktopParentStdinSource;
  readonly exit: (code: number) => void;
}): void {
  const env = input.env ?? process.env;
  const argv = input.argv ?? process.argv;
  installDesktopStdioErrorGuard([input.stdout ?? process.stdout, input.stderr ?? process.stderr]);
  installDesktopParentStdinExitGuard({
    enabled:
      env.ENDURAGENT_EXIT_ON_PARENT_STDIN_EOF === "1" && !argv.includes("--desktop-security-smoke"),
    stdin: input.stdin ?? process.stdin,
    exit: input.exit,
  });
}

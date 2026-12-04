import type { DesktopDaemonLifecycleState } from "./daemon-lifecycle.js";

interface ReopenableWindow {
  readonly webContents: { isCrashed(): boolean };
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  destroy(): void;
}

export function reopenMainWindow<Window extends ReopenableWindow>(
  window: Window | null,
  input: {
    readonly daemon: DesktopDaemonLifecycleState;
    readonly reload: (window: Window, generation: number) => boolean;
    readonly reveal: boolean;
  },
): Window | null {
  if (window === null) return null;
  const { daemon } = input;
  if (
    window.webContents.isCrashed() &&
    daemon.status === "ready" &&
    !input.reload(window, daemon.generation)
  ) {
    window.destroy();
    return null;
  }
  if (input.reveal) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
  return window;
}

import { join } from "node:path";
import {
  app,
  clipboard,
  crashReporter,
  ipcMain,
  net,
  type BrowserWindow,
  type WebContents,
} from "electron";
import { crashReportOs } from "./crash-report.js";
import { installCrashReportCapture, recordPreviousNativeCrash } from "./crash-report-capture.js";
import { installDesktopCrashReportIpc } from "./crash-report-ipc.js";
import { createCrashReportSender, resolveCrashReportDsn } from "./crash-report-sender.js";
import { CRASH_REPORT_DIRECTORY_NAME, createCrashReportStore } from "./crash-report-store.js";
import { installDesktopCrashTelemetry, startDesktopCrashReporter } from "./crash-telemetry.js";
import { createSafeLog } from "./safe-log.js";
import { isTrustedConnectionRequest } from "./security.js";

export interface DesktopCrashReports {
  connectWindow(currentWindow: () => BrowserWindow | undefined): void;
  close(): void;
}

function isWindowContents(window: BrowserWindow | undefined, contents: WebContents): boolean {
  return window !== undefined && !window.isDestroyed() && window.webContents === contents;
}

const UNAVAILABLE: DesktopCrashReports = {
  connectWindow: () => undefined,
  close: () => undefined,
};

export function startDesktopCrashReports(): DesktopCrashReports {
  startDesktopCrashReporter({ crashReporter });
  installDesktopCrashTelemetry({ app });
  try {
    return startSavedCrashReports();
  } catch {
    createSafeLog()("desktop-crash-reports-unavailable");
    return UNAVAILABLE;
  }
}

function startSavedCrashReports(): DesktopCrashReports {
  const store = createCrashReportStore({
    root: join(app.getPath("userData"), CRASH_REPORT_DIRECTORY_NAME),
  });
  const os = crashReportOs(process.platform, process.getSystemVersion());
  const appVersion = app.getVersion();
  const savedBefore = Date.now();
  const sender = createCrashReportSender({
    dsn: resolveCrashReportDsn({
      app,
      hidden: process.env.ENDURAGENT_ACCEPTANCE_HIDDEN === "1",
      environment: process.env,
    }),
    fetch: (url, init) => net.fetch(url, init),
  });
  let currentWindow: () => BrowserWindow | undefined = () => undefined;
  if (sender.configured) {
    installCrashReportCapture({
      process,
      app,
      store,
      appVersion,
      os,
      isMainWindow: (contents) => isWindowContents(currentWindow(), contents),
    });
  }
  let sessionOpen = false;
  let disposeIpc: (() => void) | undefined;
  const openSession = (): void => {
    if (sessionOpen) return;
    sessionOpen = true;
    if (!sender.configured) {
      store.list();
      store.endSession();
      return;
    }
    recordPreviousNativeCrash({ store, crashDumps: app.getPath("crashDumps"), appVersion, os });
    app.on("will-quit", () => store.endSession());
  };
  return {
    connectWindow(nextWindow) {
      currentWindow = nextWindow;
      openSession();
      disposeIpc?.();
      disposeIpc = installDesktopCrashReportIpc({
        ipcMain,
        isTrusted: (event) => isTrustedConnectionRequest(event, currentWindow()),
        store,
        sender,
        appVersion,
        os,
        savedBefore,
        restart: () => {
          app.relaunch();
          app.quit();
        },
        writeClipboard: (text) => clipboard.writeText(text),
      });
    },
    close() {
      disposeIpc?.();
      disposeIpc = undefined;
      if (sessionOpen) store.endSession();
    },
  };
}

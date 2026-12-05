import { useEffect, useState } from "react";

export const CRASH_CARD_SENT_MS = 6_000;

export type CrashPageSendState = "idle" | "sending" | "sent" | "failed";

function fromBridge<T>(call: () => Promise<T>): Promise<T> {
  return Promise.resolve().then(call);
}

export interface CrashPageReport {
  readonly preview: DesktopCrashReportPreview | null;
  readonly canSend: boolean | null;
  readonly sendState: CrashPageSendState;
  send(): void;
  restart(): void;
  copy(text: string): Promise<boolean>;
}

export function useCrashPageReport(crash: {
  readonly errorType: string;
  readonly stack: string;
}): CrashPageReport {
  const [preview, setPreview] = useState<DesktopCrashReportPreview | null>(null);
  const [canSend, setCanSend] = useState<boolean | null>(null);
  const [sendState, setSendState] = useState<CrashPageSendState>("idle");
  const { errorType, stack } = crash;

  useEffect(() => {
    let active = true;
    const show = (next: DesktopCrashReportPreview | null, sendable: boolean): void => {
      if (!active) return;
      setPreview(next);
      setCanSend(sendable);
    };
    fromBridge(() => window.enduragentAuth.prepareCrashReport({ errorType, stack })).then(
      (reply) => show(reply.preview, reply.canSend),
      () => show(null, false),
    );
    return () => {
      active = false;
    };
  }, [errorType, stack]);

  return {
    preview,
    canSend,
    sendState,
    send() {
      if (canSend !== true || sendState === "sending" || sendState === "sent") return;
      setSendState("sending");
      fromBridge(() => window.enduragentAuth.sendCrashReport()).then(
        (outcome) => setSendState(outcome),
        () => setSendState("failed"),
      );
    },
    restart() {
      fromBridge(() => window.enduragentAuth.restartAfterCrash()).catch(() =>
        window.location.reload(),
      );
    },
    copy: (text) =>
      fromBridge(() => window.enduragentAuth.copyCrashReport(text)).catch(() => false),
  };
}

export type CrashCardState =
  | { readonly status: "loading" }
  | { readonly status: "none" }
  | { readonly status: "dismissing" }
  | {
      readonly status: "asking" | "sending";
      readonly reports: readonly DesktopCrashReportPreview[];
    }
  | { readonly status: "sent"; readonly count: number }
  | { readonly status: "failed" };

export interface SavedCrashReports {
  readonly state: CrashCardState;
  send(): void;
  dismiss(): void;
}

export function useSavedCrashReports(): SavedCrashReports {
  const [state, setState] = useState<CrashCardState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    const show = (reports: readonly DesktopCrashReportPreview[]): void => {
      if (!active) return;
      setState(reports.length === 0 ? { status: "none" } : { status: "asking", reports });
    };
    fromBridge(() => window.enduragentAuth.savedCrashReports()).then(
      (reply) => show(reply.reports),
      () => show([]),
    );
    return () => {
      active = false;
    };
  }, []);

  const sentCount = state.status === "sent" ? state.count : undefined;
  useEffect(() => {
    if (sentCount === undefined) return;
    const timer = setTimeout(() => setState({ status: "none" }), CRASH_CARD_SENT_MS);
    return () => clearTimeout(timer);
  }, [sentCount]);

  return {
    state,
    send() {
      if (state.status !== "asking") return;
      const count = state.reports.length;
      setState({ status: "sending", reports: state.reports });
      fromBridge(() => window.enduragentAuth.sendSavedCrashReports()).then(
        (outcome) =>
          setState(outcome === "sent" ? { status: "sent", count } : { status: "failed" }),
        () => setState({ status: "failed" }),
      );
    },
    dismiss() {
      if (state.status !== "asking") return;
      const hide = (): void => setState({ status: "none" });
      setState({ status: "dismissing" });
      fromBridge(() => window.enduragentAuth.dismissSavedCrashReports()).then(hide, hide);
    },
  };
}

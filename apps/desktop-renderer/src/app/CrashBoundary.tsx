import { Component, type ReactNode } from "react";
import { CrashErrorPage } from "../ui/crash/CrashErrorPage";
import { crashStackFrames } from "../ui/crash/crash-report-text";

interface CrashBoundaryState {
  readonly crash: { readonly errorType: string; readonly stack: string } | null;
}

export class CrashBoundary extends Component<{ readonly children: ReactNode }, CrashBoundaryState> {
  override state: CrashBoundaryState = { crash: null };

  static getDerivedStateFromError(error: unknown): CrashBoundaryState {
    return { crash: crashStackFrames(error) };
  }

  override render(): ReactNode {
    const crash = this.state.crash;
    if (crash === null) return this.props.children;
    return <CrashErrorPage errorType={crash.errorType} stack={crash.stack} />;
  }
}

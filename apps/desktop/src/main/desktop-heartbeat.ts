import {
  createDesktopUsagePingController,
  desktopUsagePingChannelForPlatform,
  type DesktopUsagePingController,
} from "./desktop-usage-ping.js";
import { createDesktopUsagePingStateStore } from "./desktop-usage-ping-state.js";

export interface DesktopRelease {
  readonly official: boolean;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly appVersion: string;
  readonly request: (url: string, init: RequestInit) => Promise<Response>;
}

export function createDesktopHeartbeat(
  release: DesktopRelease,
  preferencesRoot: string,
): DesktopUsagePingController | undefined {
  const channel = desktopUsagePingChannelForPlatform(release.platform);
  if (channel === undefined) return undefined;
  return createDesktopUsagePingController({
    releaseEligible: release.official && release.environment.ENDURAGENT_NO_USAGE_PING !== "1",
    version: release.appVersion,
    channel,
    state: createDesktopUsagePingStateStore({ root: preferencesRoot }),
    request: release.request,
  });
}

import type { Phrasebook } from "@enduragent/i18n/messages";
import englishCatalog from "../../../../packages/i18n/catalogs/en.json" with { type: "json" };
import { keyFoldersFromArguments, type KeyFolderNames } from "./key-folder-names.js";
import { regionFirstDayFromArguments, type RegionFirstDay } from "./region-week.js";

export interface DesktopPlatformProjection {
  readonly platform: "darwin" | "win32";
  readonly firstDayOfWeek: RegionFirstDay;
  readonly keyFolders?: KeyFolderNames;
  readonly capabilities: { readonly codexAgent: boolean };
  readonly copy: {
    readonly computer: string;
    readonly operatingSystem: "macOS" | "Windows";
    readonly restartComputer: string;
  };
}

export function desktopPlatformTokens(platform: NodeJS.Platform = process.platform) {
  return {
    product: "Enduragent",
    operatingSystem: platform === "win32" ? "Windows" : "macOS",
  } as const;
}

export function desktopPlatformProjection(
  platform: NodeJS.Platform = process.platform,
  phrasebook?: Phrasebook,
): DesktopPlatformProjection {
  const windows = platform === "win32";
  const tokens = desktopPlatformTokens(platform);
  const keyFolders = keyFoldersFromArguments(process.argv);
  const english = englishCatalog.desktop;
  const computer = windows
    ? (phrasebook?.say("desktop.platform.computerPc") ?? english.platform.computerPc)
    : (phrasebook?.say("desktop.platform.computerMac") ?? english.platform.computerMac);
  return Object.freeze({
    platform: windows ? "win32" : "darwin",
    firstDayOfWeek: regionFirstDayFromArguments(process.argv),
    ...(keyFolders === null ? {} : { keyFolders: Object.freeze(keyFolders) }),
    capabilities: Object.freeze({ codexAgent: !windows }),
    copy: Object.freeze({
      computer,
      operatingSystem: tokens.operatingSystem,
      restartComputer: windows
        ? (phrasebook?.say("desktop.platform.restartPc") ?? english.platform.restartPc)
        : (phrasebook?.say("desktop.platform.restartMac") ?? english.platform.restartMac),
    }),
  });
}

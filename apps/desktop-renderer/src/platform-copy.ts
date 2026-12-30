import type { UnusableKeyFolder } from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";

export interface DesktopPlatformProjection {
  readonly platform: "darwin" | "win32";
  readonly firstDayOfWeek: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly keyFolders?: Readonly<Record<UnusableKeyFolder, string>>;
  readonly capabilities: {
    readonly codexAgent: boolean;
  };
  readonly copy: {
    readonly computer: "this Mac" | "this PC";
    readonly operatingSystem: "macOS" | "Windows";
  };
}

const DARWIN_FALLBACK: DesktopPlatformProjection = Object.freeze({
  platform: "darwin",
  firstDayOfWeek: 1,
  capabilities: Object.freeze({ codexAgent: true }),
  copy: Object.freeze({
    computer: "this Mac",
    operatingSystem: "macOS",
  }),
});

export function rendererPlatformProjection(
  projection?: DesktopPlatformProjection,
): DesktopPlatformProjection {
  if (projection !== undefined) return projection;
  if (typeof window === "undefined") return DARWIN_FALLBACK;
  const auth: { readonly platform?: DesktopPlatformProjection } | undefined = window.enduragentAuth;
  return auth?.platform ?? DARWIN_FALLBACK;
}

export const PLATFORM_COPY = rendererPlatformProjection().copy;

export function platformCredentialEncryptionUnavailable(
  projection: DesktopPlatformProjection = rendererPlatformProjection(),
): Message {
  return projection.platform === "win32"
    ? msg("shell.platform.credentialEncryptionUnavailable.windows", {
        operatingSystem: projection.copy.operatingSystem,
        encryption: "DPAPI",
        product: "Enduragent",
      })
    : msg("shell.platform.credentialEncryptionUnavailable.mac", {
        operatingSystem: projection.copy.operatingSystem,
        keychain: "Keychain",
      });
}

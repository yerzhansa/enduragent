import type { UnusableKeyFolder } from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";
import { rendererPlatformProjection, type DesktopPlatformProjection } from "../platform-copy";

export function unusableKeyFolderMessage(
  _folder: UnusableKeyFolder,
  _projection: DesktopPlatformProjection = rendererPlatformProjection(),
): Message {
  return msg("setup.error.storageFailed");
}

import { KEY_FOLDER_NAMES, type UnusableKeyFolder } from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { InfoTooltip } from "@enduragent/ui";
import type { ReactElement } from "react";
import { rendererPlatformProjection, type DesktopPlatformProjection } from "../platform-copy";

export function unusableKeyFolderMessage(
  folder: UnusableKeyFolder,
  projection: DesktopPlatformProjection = rendererPlatformProjection(),
): Message {
  return msg("setup.error.folderUnusable", {
    product: "Enduragent",
    folder: projection.keyFolders?.[folder] ?? KEY_FOLDER_NAMES[folder],
  });
}

export function MessageWithHelp({ message }: { readonly message: Message }): ReactElement {
  const { say } = usePhrasebook();
  if (message.key !== "setup.error.folderUnusable") return <>{say(message)}</>;
  const howToFix = say("setup.error.folderUnusableInfoLabel");
  return (
    <span className="flex items-center gap-1">
      <span className="min-w-0 wrap-anywhere">{say(message)}</span>
      <InfoTooltip label={howToFix} title={howToFix}>
        {say("setup.error.folderUnusableInfo", { product: "Enduragent" })}
      </InfoTooltip>
    </span>
  );
}

import { join } from "node:path";
import { app, safeStorage } from "electron";
import { CREDENTIAL_DIRECTORY_NAME } from "./credential-vault.js";
import { probePackagedKeychainBackendSelection } from "./keychain-backend-selection-probe.js";
import { LEGACY_TELEGRAM_DIRECTORY_NAME } from "./legacy-telegram-files.js";

export async function runKeychainBindingProbe(): Promise<void> {
  await app.whenReady();
  if (!app.isPackaged) {
    process.stderr.write("ENDURAGENT_KEYCHAIN_BINDING_PROBE refused\n");
    app.exit(1);
    return;
  }
  const userData = app.getPath("userData");
  const result = await probePackagedKeychainBackendSelection({
    credentialRoot: join(userData, CREDENTIAL_DIRECTORY_NAME),
    telegramRoot: join(userData, LEGACY_TELEGRAM_DIRECTORY_NAME),
    location: {
      platform: process.platform,
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      applicationPath: app.getAppPath(),
    },
    safeStorage,
  });
  process.stdout.write(`ENDURAGENT_KEYCHAIN_BINDING_PROBE ${JSON.stringify(result)}\n`);
  app.exit(0);
}

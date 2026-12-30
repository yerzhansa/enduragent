import { z } from "zod";

export const UnusableKeyFolderSchema = z.enum(["key-folder-unusable", "telegram-folder-unusable"]);
export type UnusableKeyFolder = z.infer<typeof UnusableKeyFolderSchema>;

export const KEY_FOLDER_NAMES = {
  "key-folder-unusable": "credentials-v1",
  "telegram-folder-unusable": "telegram-channel-v1",
} as const satisfies Readonly<Record<UnusableKeyFolder, string>>;

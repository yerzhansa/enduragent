import { KEY_FOLDER_NAMES, type UnusableKeyFolder } from "@enduragent/coach-contract";

export const CREDENTIAL_DIRECTORY_NAME = KEY_FOLDER_NAMES["key-folder-unusable"];
export const LEGACY_TELEGRAM_DIRECTORY_NAME = KEY_FOLDER_NAMES["telegram-folder-unusable"];

const KEY_FOLDERS_ARGUMENT = "--enduragent-key-folders=";

export type KeyFolderNames = Readonly<Record<UnusableKeyFolder, string>>;

export interface KeyFolderPlace {
  readonly userData: string;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly environment: Readonly<Record<string, string | undefined>>;
}

function shortPath(path: string, place: KeyFolderPlace): string {
  const windows = place.platform === "win32";
  const comparable = (value: string): string => (windows ? value.toLowerCase() : value);
  const starts: readonly (readonly [string, string | undefined])[] = windows
    ? [
        ["%LOCALAPPDATA%", place.environment.LOCALAPPDATA],
        ["%USERPROFILE%", place.environment.USERPROFILE],
      ]
    : [["~", place.home]];
  for (const [name, folder] of starts) {
    if (folder === undefined || folder === "") continue;
    const start = `${folder}${windows ? "\\" : "/"}`;
    if (comparable(path).startsWith(comparable(start))) return name + path.slice(folder.length);
  }
  return path;
}

export function keyFoldersArgument(place: KeyFolderPlace): string {
  const separator = place.platform === "win32" ? "\\" : "/";
  const name = (folder: string): string =>
    shortPath(`${place.userData}${separator}${folder}`, place);
  const names: KeyFolderNames = {
    "key-folder-unusable": name(CREDENTIAL_DIRECTORY_NAME),
    "telegram-folder-unusable": name(LEGACY_TELEGRAM_DIRECTORY_NAME),
  };
  return `${KEY_FOLDERS_ARGUMENT}${encodeURIComponent(JSON.stringify(names))}`;
}

function parsedNames(encoded: string): unknown {
  try {
    return JSON.parse(decodeURIComponent(encoded));
  } catch {
    return null;
  }
}

export function keyFoldersFromArguments(argv: readonly string[]): KeyFolderNames | null {
  const argument = argv.find((value) => value.startsWith(KEY_FOLDERS_ARGUMENT));
  if (argument === undefined) return null;
  const names = parsedNames(argument.slice(KEY_FOLDERS_ARGUMENT.length));
  if (typeof names !== "object" || names === null) return null;
  const keyFolder: unknown = Reflect.get(names, "key-folder-unusable");
  const telegramFolder: unknown = Reflect.get(names, "telegram-folder-unusable");
  if (typeof keyFolder !== "string" || typeof telegramFolder !== "string") return null;
  return { "key-folder-unusable": keyFolder, "telegram-folder-unusable": telegramFolder };
}

import type { UnusableKeyFolder } from "@enduragent/coach-contract";

export type KeyFolderNames = Readonly<Record<UnusableKeyFolder, string>>;

export interface KeyFolderPlace {
  readonly userData: string;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly environment: Readonly<Record<string, string | undefined>>;
}

export function keyFoldersArgument(_place: KeyFolderPlace): string {
  return "";
}

export function keyFoldersFromArguments(_argv: readonly string[]): KeyFolderNames | null {
  return null;
}

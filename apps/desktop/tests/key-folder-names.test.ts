import { describe, expect, it } from "vitest";
import {
  keyFoldersArgument,
  keyFoldersFromArguments,
  type KeyFolderPlace,
} from "../src/main/key-folder-names.js";
import { desktopPlatformProjection } from "../src/main/platform-copy.js";

const MAC: KeyFolderPlace = {
  userData: "/Users/alex/Library/Application Support/@enduragent/desktop",
  home: "/Users/alex",
  platform: "darwin",
  environment: {},
};
const PC: KeyFolderPlace = {
  userData: "C:\\Users\\alex\\AppData\\Local\\Enduragent",
  home: "C:\\Users\\alex",
  platform: "win32",
  environment: {
    LOCALAPPDATA: "C:\\Users\\alex\\AppData\\Local",
    USERPROFILE: "C:\\Users\\alex",
  },
};

const windowNames = (place: KeyFolderPlace) =>
  keyFoldersFromArguments(["/Applications/Enduragent.app", keyFoldersArgument(place)]);

describe("the names of the key folders in the window", () => {
  it("writes ~ for the home folder on a Mac", () => {
    expect(windowNames(MAC)).toEqual({
      "key-folder-unusable": "~/Library/Application Support/@enduragent/desktop/credentials-v1",
      "telegram-folder-unusable":
        "~/Library/Application Support/@enduragent/desktop/telegram-channel-v1",
    });
  });

  it("writes the variable that File Explorer opens on Windows", () => {
    expect(windowNames(PC)).toEqual({
      "key-folder-unusable": "%LOCALAPPDATA%\\Enduragent\\credentials-v1",
      "telegram-folder-unusable": "%LOCALAPPDATA%\\Enduragent\\telegram-channel-v1",
    });
    expect(
      windowNames({
        ...PC,
        userData: "c:\\users\\Alex\\Enduragent",
      })?.["key-folder-unusable"],
    ).toBe("%USERPROFILE%\\Enduragent\\credentials-v1");
  });

  it("writes the whole path of a folder outside the home folder", () => {
    expect(
      windowNames({ ...MAC, userData: "/Users/alexandra/keys" })?.["key-folder-unusable"],
    ).toBe("/Users/alexandra/keys/credentials-v1");
    expect(windowNames({ ...PC, userData: "D:\\Keys" })?.["key-folder-unusable"]).toBe(
      "D:\\Keys\\credentials-v1",
    );
  });

  it("keeps a folder name with letters, spaces and signs of any language", () => {
    expect(
      windowNames({ ...MAC, userData: "/Users/alex/Ключи & 100% мои" })?.["key-folder-unusable"],
    ).toBe("~/Ключи & 100% мои/credentials-v1");
  });

  it.each([
    [[]],
    [["--enduragent-key-folders="]],
    [["--enduragent-key-folders=%"]],
    [["--enduragent-key-folders=%7B%7D"]],
    [[`--enduragent-key-folders=${encodeURIComponent('{"key-folder-unusable":1}')}`]],
  ])("reads nothing from arguments without names: %j", (argv) => {
    expect(keyFoldersFromArguments(argv)).toBeNull();
  });

  it("gives them to the window with what else it knows about the computer", () => {
    const argv = process.argv;
    process.argv = [...argv, keyFoldersArgument(MAC)];
    try {
      expect(desktopPlatformProjection("darwin")).toHaveProperty("keyFolders", windowNames(MAC));
    } finally {
      process.argv = argv;
    }
    expect(desktopPlatformProjection("darwin")).not.toHaveProperty("keyFolders");
  });
});

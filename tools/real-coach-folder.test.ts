import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { realCoachFolderOf } from "./real-coach-folder.js";

describe("the folders that a tool with made-up chats must not write to", () => {
  let scratch: string;
  let home: string;
  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "real-coach-folder-")));
    home = join(scratch, "home");
    mkdirSync(home);
  });
  afterEach(() => rmSync(scratch, { recursive: true, force: true }));

  function link(target: string): string {
    const path = join(scratch, "link");
    symlinkSync(target, path, "junction");
    return path;
  }

  describe.each([".enduragent", ".cycling-coach"])("~/%s", (name) => {
    const refuses = (path: string) => expect(realCoachFolderOf(path, home)).toBe(join(home, name));

    it("is refused before it exists", () => {
      refuses(join(home, name));
      refuses(join(home, name, "cycling"));
    });

    it("is refused with a trailing slash, a detour or other letter case", () => {
      mkdirSync(join(home, name));
      refuses(`${join(home, name)}/`);
      refuses(`${home}/other/../${name}`);
      refuses(join(home, name.toUpperCase()));
      refuses(join(home, name.toUpperCase(), "Cycling"));
    });

    it("is refused for a folder inside it, there or not", () => {
      mkdirSync(join(home, name, "cycling"), { recursive: true });
      refuses(join(home, name, "cycling"));
      refuses(join(home, name, "new", "deeper"));
    });

    it("is refused through a link to it, to its home or to a folder inside it", () => {
      mkdirSync(join(home, name, "cycling"), { recursive: true });
      const toFolder = link(join(home, name));
      refuses(toFolder);
      refuses(join(toFolder, "new"));
      rmSync(toFolder);
      const toHome = link(home);
      refuses(join(toHome, name));
      rmSync(toHome);
      refuses(link(join(home, name, "cycling")));
    });

    it("is refused by its real place when it is a link itself", () => {
      const elsewhere = join(scratch, "other-disk");
      mkdirSync(elsewhere);
      symlinkSync(elsewhere, join(home, name), "junction");
      refuses(elsewhere);
      refuses(join(elsewhere, "new"));
    });
  });

  it("stops at a link to nowhere, because its place cannot be compared", () => {
    expect(() => realCoachFolderOf(link(join(scratch, "gone")), home)).toThrow("ENOENT");
  });

  it("lets a throwaway folder through, also one with a similar name", () => {
    mkdirSync(join(home, ".enduragent"));
    const throwaway = [
      join(scratch, "throwaway"),
      join(home, ".enduragent-scratch"),
      join(home, "copies", ".enduragent"),
    ];
    for (const path of throwaway) expect(realCoachFolderOf(path, home)).toBeUndefined();
  });
});

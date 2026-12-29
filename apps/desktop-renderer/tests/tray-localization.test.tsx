import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import german from "../../../packages/i18n/catalogs/de.json";

const root = resolve(import.meta.dirname, "..");

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("lang");
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function openPopup(language: string): Promise<string | null | undefined> {
  document.documentElement.innerHTML = await readFile(resolve(root, "tray.html"), "utf8");
  document.documentElement.removeAttribute("lang");
  const written = document.querySelector("main")?.textContent;
  vi.stubGlobal("navigator", { languages: [language] });
  await import("../src/tray");
  await vi.waitFor(() => expect(document.documentElement.lang).toBe(language.slice(0, 2)));
  return written;
}

describe("tray localization", () => {
  it("keeps the written English text for an English system", async () => {
    const written = await openPopup("en-GB");
    expect(document.querySelector("main")?.textContent).toBe(written);
  });

  it("shows the popup in the language of the system", async () => {
    await openPopup("de-DE");
    expect(document.querySelector("#residency-heading")?.textContent).toBe(
      german.desktop.tray.ready,
    );
    expect(document.querySelector("article > strong")?.textContent).toBe(
      german.desktop.tray.runningInMenuBar,
    );
  });
});

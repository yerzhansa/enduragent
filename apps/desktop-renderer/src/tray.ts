import { describeLanguage, normalizeLocaleHint } from "@enduragent/i18n";
import { createPhrasebook, type Phrasebook } from "@enduragent/i18n/messages";

function renderTrayCopy(book: Phrasebook): void {
  document
    .querySelector("main")
    ?.setAttribute("aria-label", book.say("desktop.tray.menuBarStatus", { product: "Enduragent" }));
  document
    .querySelector("header span[aria-label]")
    ?.setAttribute("aria-label", book.say("desktop.tray.running", { product: "Enduragent" }));
  const copy: readonly (readonly [string, string])[] = [
    ["section > p:first-child", book.say("desktop.tray.coach")],
    ["#residency-heading", book.say("desktop.tray.ready")],
    ["article:first-child > span:first-child", book.say("desktop.tray.residency")],
    ["article:first-child > strong", book.say("desktop.tray.runningInMenuBar")],
    ["article:first-child > span:last-child", book.say("desktop.tray.tag.active")],
    ["section > p:last-child", book.say("desktop.tray.closeHint")],
  ];
  for (const [selector, text] of copy) {
    const node = document.querySelector(selector);
    if (node !== null && node.textContent?.trim() !== text) node.textContent = text;
  }
  document.documentElement.lang = book.tag;
}

const tag = normalizeLocaleHint(navigator.languages) ?? "en";
void createPhrasebook({ tag, locale: describeLanguage(tag).defaultLocale })
  .catch(() => createPhrasebook({ tag: "en", locale: describeLanguage("en").defaultLocale }))
  .then(renderTrayCopy);

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") window.close();
});

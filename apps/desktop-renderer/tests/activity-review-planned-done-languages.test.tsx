import type { LanguageTag } from "@enduragent/coach-contract";
import { render } from "@testing-library/react";
import { LANGUAGE_OPTIONS } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { LanguageProvider } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { usePlannedDoneText } from "../src/ui/activity-review/planned-done-text";
import { FTP, THRESHOLD_4X8, plannedSteps } from "./planned-done-fixture";

const DASHES = /[-\u2010\u2012-\u2014\u301c\uff5e]/u;

function Cells(): ReactElement {
  const text = usePlannedDoneText();
  const watts = plannedSteps(THRESHOLD_4X8, FTP).find((step) => step.watts?.kind === "range");
  const percent = plannedSteps(THRESHOLD_4X8, null).find((step) => step.target.kind === "range");
  if (watts === undefined || percent === undefined) throw new TypeError("No range step");
  return (
    <ul>
      <li data-cell="watts">{text.planned({ kind: "step", step: watts, seconds: 480 })}</li>
      <li data-cell="percent">{text.planned({ kind: "step", step: percent, seconds: 480 })}</li>
      <li data-cell="reps">
        {text.done({ kind: "done", seconds: 480, watts: [274, 276, 279], work: true })}
      </li>
      <li data-cell="range">
        {text.done({
          kind: "done",
          seconds: 30,
          watts: [258, 252, 264, 255, 260, 257, 261],
          work: true,
        })}
      </li>
      <li data-cell="label">
        {text.label({ kind: "reps", reps: Array.from({ length: 20 }, (_, rep) => rep + 1) })}
      </li>
      <li data-cell="rep">{text.label({ kind: "reps", reps: [3] })}</li>
      <li data-cell="twoReps">{text.label({ kind: "reps", reps: [1, 2] })}</li>
      <li data-cell="recovery">{text.label({ kind: "recoveries", reps: [3] })}</li>
      <li data-cell="off">
        {text.difference({
          kind: "off",
          length: { kind: "short", seconds: 110 },
          power: { kind: "below", watts: 16 },
        })}
      </li>
      <li data-cell="notDone">{text.difference({ kind: "not-done" })}</li>
    </ul>
  );
}

async function cells(tag: LanguageTag, locale: string): Promise<Record<string, string>> {
  const phrasebook = await createPhrasebook({ tag, locale });
  const view = render(
    <LanguageProvider tag={tag} locale={locale} phrasebook={phrasebook}>
      <Cells />
    </LanguageProvider>,
  );
  const found = Object.fromEntries(
    [...view.container.querySelectorAll("li")].map((cell) => [
      cell.getAttribute("data-cell") ?? "",
      cell.textContent ?? "",
    ]),
  );
  view.unmount();
  return found;
}

function between(text: string | undefined, first: string, last: string): string {
  const start = text?.indexOf(first) ?? -1;
  const end = text?.indexOf(last, start + first.length) ?? -1;
  if (text === undefined || start < 0 || end < 0) {
    throw new TypeError(`No ${first}…${last} in ${text}`);
  }
  return text.slice(start + first.length, end);
}

describe("planned against done in each language", () => {
  it.each(LANGUAGE_OPTIONS)(
    "keeps a range joined, and lets merged reps wrap between values but not before the unit, in $tag",
    async ({ tag, defaultLocale }) => {
      const found = await cells(tag, defaultLocale);

      expect(between(found.watts, "252", "265")).toMatch(/^(?:\u2060\S\u2060|~)$/u);
      expect(between(found.percent, "94", "99")).toMatch(/^(?:\u2060\S\u2060|~)$/u);
      expect(between(found.reps, "274", "276")).toMatch(/\D/u);
      expect(between(found.reps, "276", "279")).toMatch(/\D/u);
      expect(between(found.reps, "274", "279")).not.toMatch(/\u00a0/u);
      expect(between(found.reps, "279", "W")).toBe("\u00a0");
    },
  );

  it.each(LANGUAGE_OPTIONS)(
    "shows seven merged reps as their lowest to highest power, joined like a planned range, in $tag",
    async ({ tag, defaultLocale }) => {
      const found = await cells(tag, defaultLocale);

      expect(between(found.range, "252", "264")).toMatch(/^(?:\u2060\S\u2060|~)$/u);
      expect(between(found.range, "264", "W")).toBe("\u00a0");
      expect(found.range).not.toMatch(/25[5-8]|26[01]/u);
    },
  );

  it.each(LANGUAGE_OPTIONS)(
    "never breaks a rep label at its dash, or at the space before its number, in $tag",
    async ({ tag, defaultLocale }) => {
      const found = await cells(tag, defaultLocale);
      const labels = [found.rep, found.twoReps, found.label, found.recovery];

      expect(found.label?.replace(/\u2060\S\u2060/gu, "")).not.toMatch(DASHES);
      expect(labels.filter((label) => label === undefined || / \d/u.test(label))).toEqual([]);
    },
  );

  it.each(LANGUAGE_OPTIONS)(
    "lets a difference wrap only between its length and its power in $tag",
    async ({ tag, defaultLocale }) => {
      const found = await cells(tag, defaultLocale);

      expect(found.off?.split(" · ").map((half) => half.includes(" "))).toEqual([false, false]);
      expect(found.notDone).not.toContain(" ");
    },
  );
});

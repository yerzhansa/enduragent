import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isSendableUsageControl } from "../packages/coach-contract/src/usage-events.js";
import { findUsageControlProblems, readControlIds } from "./check-usage-controls.js";

const IDS = "apps/desktop-renderer/src/usage-events/control-ids/calendar.ts";
const VIEW = "apps/desktop-renderer/src/ui/calendar/Week.tsx";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "usage-controls-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(path: string, contents: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

function listIds(...ids: string[]): void {
  write(IDS, `export const CALENDAR = ${JSON.stringify(ids)} as const;\n`);
}

function problems(): string[] {
  return findUsageControlProblems(root).map(
    ({ problem, file, line, detail }) => `${problem} ${file}:${line} ${detail}`,
  );
}

describe("check-usage-controls", () => {
  it("passes a control whose id is in the list", () => {
    listIds("calendar.week.next");
    write(VIEW, `export const Week = () => <button data-usage="calendar.week.next">Next</button>;`);

    expect(problems()).toEqual([]);
  });

  it.each([
    ["a button", `<button onClick={next}>Next</button>`, "<button>"],
    ["a link", `<a href="https://enduragent.icu">Site</a>`, "<a>"],
    ["a kit button", `<Button variant="ghost">Next</Button>`, "<Button>"],
    ["a switch", `<Switch checked={on} />`, "<Switch>"],
    ["a checkbox input", `<input type="checkbox" />`, "<input>"],
    ["an element with a click handler", `<div onClick={next} />`, "<div>"],
  ])("reports %s with no id", (_, markup, tag) => {
    listIds();
    write(VIEW, `export const Week = () => (\n  ${markup}\n);`);

    expect(problems()).toEqual([`missing-id ${VIEW}:2 ${tag}`]);
  });

  it("leaves a text input alone", () => {
    listIds();
    write(VIEW, `export const Week = () => <input type="text" />;`);

    expect(problems()).toEqual([]);
  });

  it("reads an id passed through a component's usage prop", () => {
    listIds("calendar.day.decrease", "calendar.day.increase");
    write(
      VIEW,
      `export const Week = () => (
  <Stepper usage={{ decrease: "calendar.day.decrease", increase: "calendar.day.increase" }} />
);`,
    );

    expect(problems()).toEqual([]);
  });

  it("trusts a control that forwards its props, because the caller names it", () => {
    listIds();
    write(VIEW, `export const Row = (props: Props) => <button {...props} />;`);

    expect(problems()).toEqual([]);
  });

  it("accepts an element marked as not a control, with a reason", () => {
    listIds();
    write(
      VIEW,
      `export const Week = () => (
  <>
    <div onClick={stop} data-usage-none="stops the click from closing the sheet" />
    <div onClick={stop} data-usage-none="" />
  </>
);`,
    );

    expect(problems()).toEqual([`missing-reason ${VIEW}:4 <div>`]);
  });

  it("reports an id that is not in the list", () => {
    listIds();
    write(VIEW, `export const Week = () => <button data-usage="calendar.week.next">Next</button>;`);

    expect(problems()).toEqual([`unknown-id ${VIEW}:1 calendar.week.next`]);
  });

  it("reports a listed id that no control uses", () => {
    listIds("calendar.week.next");

    expect(problems()).toEqual([
      "unused-id apps/desktop-renderer/src/usage-events/control-ids:0 calendar.week.next",
    ]);
  });

  it("counts an id named in code outside JSX as used", () => {
    listIds("calendar.week.next");
    write(
      "apps/desktop-renderer/src/calendar/keys.ts",
      `export const NEXT_WEEK_KEY = { usage: "calendar.week.next" };`,
    );

    expect(problems()).toEqual([]);
  });

  it.each([
    ["a label", "Sweet spot 3x20"],
    ["a single word", "next"],
    ["capital letters", "calendar.Week.next"],
    ["more than five parts", "a.b.c.d.e.f"],
    ["more than 64 characters", `calendar.${"week".repeat(16)}`],
  ])("reports a listed id that is %s", (_, id) => {
    listIds(id);
    write(VIEW, `export const Week = () => <button data-usage="${id}">Next</button>;`);

    expect(problems()).toEqual([`malformed-id ${IDS}:1 ${id}`]);
  });

  it("reports an id listed twice", () => {
    listIds("calendar.week.next", "calendar.week.next");
    write(VIEW, `export const Week = () => <button data-usage="calendar.week.next">Next</button>;`);

    expect(problems()).toEqual([`duplicate-id ${IDS}:1 calendar.week.next`]);
  });

  it("checks one area alone without reporting ids used elsewhere", () => {
    listIds("calendar.week.next", "settings.reset");
    write(VIEW, `export const Week = () => <button data-usage="calendar.week.next">Next</button>;`);

    expect(findUsageControlProblems(root, "apps/desktop-renderer/src/ui/calendar")).toEqual([]);
  });
});

describe("this repository", () => {
  it("gives every control a usage id from the list", () => {
    expect(findUsageControlProblems(".")).toEqual([]);
  });

  it("lists only ids the app is allowed to send", () => {
    const { ids } = readControlIds(".");

    expect(ids.size).toBeGreaterThan(0);
    expect([...ids].filter((id) => !isSendableUsageControl(id))).toEqual([]);
  });
});

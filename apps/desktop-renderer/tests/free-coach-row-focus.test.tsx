import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { returnFocusWhenReady } from "../src/ui/free-coach/row-focus";

let heading: HTMLElement;
let trigger: HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  document.body.innerHTML =
    '<h2 tabindex="-1">Setup</h2><button type="button" disabled>Change</button><input aria-label="Other" />';
  heading = document.querySelector("h2") as HTMLElement;
  trigger = document.querySelector("button") as HTMLButtonElement;
  (document.activeElement as HTMLElement | null)?.blur();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("putting focus back after the Free Coach row goes", () => {
  it("holds focus on the Setup heading while the trigger is disabled, then moves it to the trigger", () => {
    const stop = returnFocusWhenReady(
      () => trigger,
      () => heading,
    );
    expect(document.activeElement).toBe(heading);

    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(heading);
    trigger.disabled = false;
    vi.advanceTimersByTime(20);
    expect(document.activeElement).toBe(trigger);
    stop();
  });

  it("waits for a trigger that is not mounted yet", () => {
    let mounted: HTMLButtonElement | null = null;
    const stop = returnFocusWhenReady(
      () => mounted,
      () => heading,
    );
    trigger.disabled = false;
    mounted = trigger;
    vi.advanceTimersByTime(20);
    expect(document.activeElement).toBe(trigger);
    stop();
  });

  it("leaves focus alone once the athlete moves it somewhere else", () => {
    const stop = returnFocusWhenReady(
      () => trigger,
      () => heading,
    );
    const other = document.querySelector("input") as HTMLInputElement;
    other.focus();
    trigger.disabled = false;
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(other);
    stop();
  });

  it("puts focus back on the trigger when the row re-renders it after the first return", () => {
    trigger.disabled = false;
    const stop = returnFocusWhenReady(
      () => document.querySelector("button"),
      () => heading,
    );
    expect(document.activeElement).toBe(trigger);

    trigger.disabled = true;
    vi.advanceTimersByTime(20);
    const replaced = document.createElement("button");
    replaced.type = "button";
    replaced.textContent = "Change";
    trigger.replaceWith(replaced);
    vi.advanceTimersByTime(20);
    expect(document.activeElement).toBe(replaced);
    stop();
  });

  it("keeps the athlete's own focus choice after the return, even if that control goes away", () => {
    trigger.disabled = false;
    const stop = returnFocusWhenReady(
      () => trigger,
      () => heading,
    );
    const other = document.querySelector("input") as HTMLInputElement;
    other.focus();
    vi.advanceTimersByTime(20);
    other.remove();
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(document.body);
    stop();
  });

  it("stops trying after a few seconds and keeps focus on the heading", () => {
    const stop = returnFocusWhenReady(
      () => trigger,
      () => heading,
    );
    vi.advanceTimersByTime(3_100);
    trigger.disabled = false;
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(heading);
    stop();
  });

  it("leaves focus on the page when the athlete clicks blank space during the return", () => {
    trigger.disabled = false;
    const stop = returnFocusWhenReady(
      () => trigger,
      () => heading,
    );
    expect(document.activeElement).toBe(trigger);
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    trigger.blur();
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(document.body);
    stop();
  });

  it("does not hop to the heading while focus is still on the trigger that turned off", () => {
    trigger.disabled = false;
    trigger.focus();
    const visits: Element[] = [];
    heading.addEventListener("focus", () => visits.push(heading));
    trigger.disabled = true;
    const stop = returnFocusWhenReady(
      () => trigger,
      () => heading,
    );
    vi.advanceTimersByTime(40);
    trigger.disabled = false;
    vi.advanceTimersByTime(20);
    expect(document.activeElement).toBe(trigger);
    expect(visits).toEqual([]);
    stop();
  });

  it("the returned stop ends the return", () => {
    const stop = returnFocusWhenReady(
      () => trigger,
      () => heading,
    );
    expect(document.activeElement).toBe(heading);
    stop();
    trigger.disabled = false;
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(heading);
  });

  it("ends on the Setup heading when Change stays off for the whole return", () => {
    trigger.disabled = false;
    trigger.focus();
    trigger.disabled = true;
    const stop = returnFocusWhenReady(
      () => trigger,
      () => heading,
    );
    vi.advanceTimersByTime(3_100);
    expect(document.activeElement).toBe(heading);
    stop();
  });
});

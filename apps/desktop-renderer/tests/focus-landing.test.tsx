import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  followFocus,
  holdFocus,
  landFocus,
  moveFocus,
  resetFocusLanding,
} from "../src/ui/focus-landing";

const added: Element[] = [];

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  inside: HTMLElement = document.body,
  attributes: Record<string, string> = {},
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, value);
  if (tag === "div") made.tabIndex = -1;
  inside.append(made);
  added.push(made);
  return made;
}

beforeEach(() => resetFocusLanding());

afterEach(() => {
  for (const made of added.splice(0)) made.remove();
  resetFocusLanding();
});

describe("the shared focus check", () => {
  it("a landing that cannot take focus does not replace the last landing", () => {
    const heading = element("div");
    const off = element("button");
    off.disabled = true;
    const next = element("button");
    landFocus(heading);
    landFocus(off);
    expect(heading).toHaveFocus();
    moveFocus(next, { landing: true });
    expect(next).toHaveFocus();
  });

  it("the reset forgets the last landing", () => {
    const heading = element("div");
    const next = element("button");
    landFocus(heading);
    resetFocusLanding();
    moveFocus(next, { landing: true });
    expect(heading).toHaveFocus();
  });

  it("a mouse press inside the landing keeps it, so the late move still happens", () => {
    const log = element("div");
    const line = element("p", log);
    const next = element("button");
    landFocus(log);
    fireEvent.pointerDown(line);
    fireEvent.click(line);
    expect(log).toHaveFocus();
    moveFocus(next, { landing: true });
    expect(next).toHaveFocus();
  });

  it("an Enter pressed outside the landing ends it, so the late move does not happen", () => {
    const heading = element("div");
    const outside = element("button");
    const next = element("button");
    landFocus(heading);
    fireEvent.keyDown(outside, { key: "Enter" });
    moveFocus(next, { landing: true });
    expect(heading).toHaveFocus();
  });

  it("a hold refused because the athlete is elsewhere leaves no hold mark on the conversation", () => {
    const log = element("div", document.body, { role: "log" });
    const card = element("div", log);
    const sidebar = element("button");
    sidebar.focus();
    holdFocus(card);
    expect(sidebar).toHaveFocus();
    expect(log).not.toHaveAttribute("data-focus-hold");
  });

  it("a hold from a card that has focus marks the conversation and lands there", () => {
    const log = element("div", document.body, { role: "log" });
    const card = element("div", log);
    const button = element("button", card);
    button.focus();
    holdFocus(card);
    expect(log).toHaveFocus();
    expect(log).toHaveAttribute("data-focus-hold", "");
  });

  it("a follow-up move goes on from the control the athlete pressed", () => {
    const pressed = element("button");
    const next = element("button");
    pressed.focus();
    fireEvent.keyDown(pressed, { key: "Enter" });
    followFocus(next);
    expect(next).toHaveFocus();
  });

  it("a follow-up move leaves focus where the athlete Tabbed after the press", () => {
    const pressed = element("button");
    const tabbed = element("button");
    const next = element("button");
    pressed.focus();
    fireEvent.keyDown(pressed, { key: "Enter" });
    tabbed.focus();
    followFocus(next);
    expect(tabbed).toHaveFocus();
  });

  it("a follow-up move may go on from anywhere inside the area it names", () => {
    const panel = element("div");
    const inside = element("button", panel);
    const heading = element("div", panel);
    inside.focus();
    followFocus(heading);
    expect(inside).toHaveFocus();
    followFocus(heading, panel);
    expect(heading).toHaveFocus();
  });

  it("a text box the app put focus in is the athlete's place, not a landing a late move goes on from", () => {
    const box = element("textarea");
    const next = element("button");
    landFocus(box);
    expect(box).toHaveFocus();
    moveFocus(next, { landing: true });
    expect(box).toHaveFocus();
  });

  it("a radio the app put focus on is still a landing", () => {
    const radio = element("input");
    radio.type = "radio";
    const next = element("button");
    landFocus(radio);
    moveFocus(next, { landing: true });
    expect(next).toHaveFocus();
  });
});

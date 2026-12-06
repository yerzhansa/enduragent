import { expect, type Locator } from "@playwright/test";
import type { PlanMirrorEvent } from "@enduragent/engine";
import { cell, isoDay, openCalendar, type Scenario } from "./calendar-app.js";

export const ONLY_45 = /^Only 45 min today/u;
export const CANT_RIDE = /^Can't ride today/u;
export const TIRED = /^Tired or sick/u;

export interface Writes {
  readonly creates: number;
  readonly updates: number;
  readonly deletes: number;
}

export function writes(scenario: Scenario): Writes {
  return {
    creates: scenario.calendar.creates.length,
    updates: scenario.calendar.updates.length,
    deletes: scenario.calendar.deletes.length,
  };
}

export function planEvent(scenario: Scenario, dateKey: number): PlanMirrorEvent {
  const event = scenario.calendar.events.find(
    (entry) => entry.dateKey === dateKey && entry.externalId !== null,
  );
  if (event === undefined) throw new TypeError(`No Plan workout on intervals.icu on ${dateKey}`);
  return event;
}

export function todayCard(scenario: Scenario, dateKey: number): Locator {
  return cell(scenario, dateKey).locator('[data-parity="life-happened-card"]');
}

export function popover(scenario: Scenario): Locator {
  return scenario.page.locator('[data-parity="life-happened-popover"]');
}

export async function openLifeHappened(scenario: Scenario, dateKey: number): Promise<Locator> {
  const card = todayCard(scenario, dateKey);
  await expect(card).toHaveAttribute("aria-haspopup", "dialog");
  await card.click();
  await expect(card).toHaveAttribute("aria-expanded", "true");
  const dialog = popover(scenario);
  await expect(dialog).toBeVisible();
  return dialog;
}

export async function openCoach(scenario: Scenario): Promise<void> {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
}

export async function reopenCalendar(scenario: Scenario): Promise<void> {
  await openCoach(scenario);
  await openCalendar(scenario);
}

export async function refreshToday(scenario: Scenario, dateKey: number): Promise<void> {
  scenario.backend.setCivilDate(isoDay(dateKey));
  await scenario.page.clock.setFixedTime(new Date(`${isoDay(dateKey)}T12:00:00Z`));
  await scenario.page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(scenario.page.locator('[data-calendar-state="ready"]')).toBeVisible();
}

export async function runningPlan(backend: Scenario["backend"]): Promise<string> {
  const seed = await backend.seedActiveTraining();
  if (seed.planId === null) throw new TypeError("Training Plan was not activated");
  return seed.planId;
}

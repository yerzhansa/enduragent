export interface RoleMetrics {
  readonly tag: string;
  readonly text: string;
  readonly width: number;
  readonly height: number;
  readonly fontSize: string;
  readonly lineHeight: string;
  readonly fontWeight: string;
  readonly padding: string;
  readonly margin: string;
  readonly gap: string;
  readonly borderRadius: string;
  readonly borderWidth: string;
  readonly color: string | null;
  readonly backgroundColor: string;
  readonly effectiveBg: string | null;
  readonly borderColor: string | null;
  readonly contrast: number | null;
}

export interface ContrastFinding {
  readonly text: string;
  readonly tag: string;
  readonly fontSize: string;
  readonly fg: string | null;
  readonly bg: string | null;
  readonly cr: number;
}

export interface LiveScreenSample {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly docOverflowX: boolean;
  readonly roles: Record<string, RoleMetrics>;
  readonly lowContrast: readonly ContrastFinding[];
}

export interface DesignBoardSample {
  readonly title: string;
  readonly w: number;
  readonly h: number;
  readonly png: string;
  readonly roles: Record<string, RoleMetrics>;
}

export const DEFAULT_DESIGN_SELECTORS: Readonly<Record<string, string>> = {
  sidebar: ".side",
  sidebarNewChatBtn: ".newchat",
  sidebarNavItem: ".nav:not(.on)",
  sidebarNavActive: ".nav.on",
  sidebarFooter: ".foot",
  pageHeader: ".top",
  pageTitle: ".top h1",
  primaryButton: ".btn.p",
  secondaryButton: ".btn:not(.p):not(.i)",
  calendarBody: ".cal",
  seasonWeekTile: ".sw",
  calendarGrid: ".grid",
  dayHeader: ".dh",
  weekLabelCell: ".wk",
  weekLabelTitle: ".wk b",
  workoutCard: ".wo",
  sheet: ".sheet, .modal, .dlg",
  banner: ".banner, .bar",
  rideListPane: ".list",
  rideListItem: ".li:not(.on):not(.sel)",
  rideListItemActive: ".li.on, .li.sel",
  verdictCard: ".verdict, .vc",
  verdictText: ".vtext, .verdict p, .vc .vt",
  plannedDoneTable: ".pd table, .tbl table, table",
  plannedDoneTh: ".pd th, .tbl th, table th",
  plannedDoneTd: ".pd td, .tbl td, table td",
  chartCard: ".ch",
  chartTitle: ".chh strong, .ch h3, .ch strong",
  factsGrid: ".facts",
  factCard: ".facts .f, .facts > div",
  nextCard: ".next",
  ftpLine: ".ftp",
  warnText: ".warn, .off",
  okText: ".ok",
  mutedText: ".mut",
};

/**
 * Self-contained browser evaluator for Claude Design HTML boards (*.dc.html).
 * Pass directly to `page.evaluate(sampleDesignDocument, selectors)`.
 */
export function sampleDesignDocument(
  selectors: Readonly<Record<string, string>>,
): Record<string, RoleMetrics> {
  function parseRgb(str: string | null): { r: number; g: number; b: number; a: number } | null {
    if (!str || str === "transparent") return null;
    const m = str.match(
      /rgba?\((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)(?:,\s*([\d.]+))?\)/,
    );
    if (m) {
      return {
        r: Math.round(Number(m[1])),
        g: Math.round(Number(m[2])),
        b: Math.round(Number(m[3])),
        a: m[4] === undefined ? 1 : Number(m[4]),
      };
    }
    const srgb = str.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/);
    if (srgb) {
      return {
        r: Math.round(Number(srgb[1]) * 255),
        g: Math.round(Number(srgb[2]) * 255),
        b: Math.round(Number(srgb[3]) * 255),
        a: srgb[4] === undefined ? 1 : Number(srgb[4]),
      };
    }
    return null;
  }

  function toHex(rgb: { r: number; g: number; b: number } | null): string | null {
    if (!rgb) return null;
    return `#${[rgb.r, rgb.g, rgb.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  }

  function lum(c: { r: number; g: number; b: number }): number {
    const s = [c.r, c.g, c.b].map((v) => {
      const n = v / 255;
      return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (s[0] ?? 0) + 0.7152 * (s[1] ?? 0) + 0.0722 * (s[2] ?? 0);
  }

  function effectiveBg(el: Element): { r: number; g: number; b: number; a: number } {
    let cur: Element | null = el;
    while (cur) {
      const bg = parseRgb(getComputedStyle(cur).backgroundColor);
      if (bg && bg.a > 0.9) return bg;
      cur = cur.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  function contrast(
    fg: { r: number; g: number; b: number } | null,
    bg: { r: number; g: number; b: number } | null,
  ): number | null {
    if (!fg || !bg) return null;
    const l1 = lum(fg);
    const l2 = lum(bg);
    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
  }

  const out: Record<string, RoleMetrics> = {};
  for (const [role, sel] of Object.entries(selectors)) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const fg = parseRgb(cs.color);
    const bg = parseRgb(cs.backgroundColor);
    const effBg = effectiveBg(el);
    const bColor = parseRgb(cs.borderTopColor);
    out[role] = {
      tag: el.tagName.toLowerCase(),
      text: (el.textContent ?? "").trim().slice(0, 60),
      width: Math.round(rect.width * 10) / 10,
      height: Math.round(rect.height * 10) / 10,
      fontSize: cs.fontSize,
      lineHeight: cs.lineHeight,
      fontWeight: cs.fontWeight,
      padding: `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
      margin: `${cs.marginTop} ${cs.marginRight} ${cs.marginBottom} ${cs.marginLeft}`,
      gap: cs.gap,
      borderRadius: cs.borderRadius,
      borderWidth: cs.borderTopWidth,
      color: toHex(fg),
      backgroundColor: bg && bg.a > 0 ? (toHex(bg) ?? "transparent") : "transparent",
      effectiveBg: toHex(effBg),
      borderColor: toHex(bColor),
      contrast: contrast(fg, effBg),
    };
  }
  return out;
}

/**
 * Self-contained browser evaluator for the live Electron desktop app.
 * Pass directly to `page.evaluate(sampleLiveDocument, customOverrides)`.
 */
export function sampleLiveDocument(
  customOverrides?: Readonly<Record<string, string>>,
): LiveScreenSample {
  function parseRgb(str: string | null): { r: number; g: number; b: number; a: number } | null {
    if (!str || str === "transparent") return null;
    const m = str.match(
      /rgba?\((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)(?:,\s*([\d.]+))?\)/,
    );
    if (m) {
      return {
        r: Math.round(Number(m[1])),
        g: Math.round(Number(m[2])),
        b: Math.round(Number(m[3])),
        a: m[4] === undefined ? 1 : Number(m[4]),
      };
    }
    const srgb = str.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/);
    if (srgb) {
      return {
        r: Math.round(Number(srgb[1]) * 255),
        g: Math.round(Number(srgb[2]) * 255),
        b: Math.round(Number(srgb[3]) * 255),
        a: srgb[4] === undefined ? 1 : Number(srgb[4]),
      };
    }
    return null;
  }

  function toHex(rgb: { r: number; g: number; b: number } | null): string | null {
    if (!rgb) return null;
    return `#${[rgb.r, rgb.g, rgb.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  }

  function lum(c: { r: number; g: number; b: number }): number {
    const s = [c.r, c.g, c.b].map((v) => {
      const n = v / 255;
      return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (s[0] ?? 0) + 0.7152 * (s[1] ?? 0) + 0.0722 * (s[2] ?? 0);
  }

  function effectiveBg(el: Element): { r: number; g: number; b: number; a: number } {
    let cur: Element | null = el;
    while (cur) {
      const bg = parseRgb(getComputedStyle(cur).backgroundColor);
      if (bg && bg.a > 0.9) return bg;
      cur = cur.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  function contrast(
    fg: { r: number; g: number; b: number } | null,
    bg: { r: number; g: number; b: number } | null,
  ): number | null {
    if (!fg || !bg) return null;
    const l1 = lum(fg);
    const l2 = lum(bg);
    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
  }

  function measure(el: Element | null): RoleMetrics | null {
    if (!el) return null;
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    const fg = parseRgb(cs.color);
    const bg = parseRgb(cs.backgroundColor);
    const effBg = effectiveBg(el);
    const bColor = parseRgb(cs.borderTopColor);
    return {
      tag: el.tagName.toLowerCase(),
      text: (el.textContent ?? "").trim().slice(0, 60),
      width: Math.round(rect.width * 10) / 10,
      height: Math.round(rect.height * 10) / 10,
      fontSize: cs.fontSize,
      lineHeight: cs.lineHeight,
      fontWeight: cs.fontWeight,
      padding: `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
      margin: `${cs.marginTop} ${cs.marginRight} ${cs.marginBottom} ${cs.marginLeft}`,
      gap: cs.gap,
      borderRadius: cs.borderRadius,
      borderWidth: cs.borderTopWidth,
      color: toHex(fg),
      backgroundColor: bg && bg.a > 0 ? (toHex(bg) ?? "transparent") : "transparent",
      effectiveBg: toHex(effBg),
      borderColor: toHex(bColor),
      contrast: contrast(fg, effBg),
    };
  }

  const q = (sel: string): Element | null => document.querySelector(sel);
  const qa = (sel: string): Element[] => Array.from(document.querySelectorAll(sel));

  const sidebar = q("aside");
  const navButtons = qa("aside nav button");
  const navActive = navButtons.find((b) => b.getAttribute("aria-current") === "page") ?? null;
  const navIdle = navButtons.find((b) => b.getAttribute("aria-current") !== "page") ?? null;
  const header = q("main header, .calendar-view header, .activity-review-view header, header");
  const h1 = q("h1");
  const allButtons = qa(
    ".calendar-view button, .activity-review-view button, aside[aria-label] button, [role='dialog'] button",
  );
  const primaryBtn =
    allButtons.find((b) => {
      const bg = parseRgb(getComputedStyle(b).backgroundColor);
      return (
        bg !== null &&
        bg.a > 0.9 &&
        ((bg.r === 56 && bg.g === 101) || (bg.r === 130 && bg.g === 174))
      );
    }) ?? null;
  const secondaryBtn =
    qa("header button").find((b) => (b.textContent ?? "").trim().length > 1) ?? null;

  const seasonStrip = q("[data-season-strip]");
  const seasonTile = seasonStrip?.querySelector("button") ?? null;
  const grid = q('[role="table"]');
  const dayHeader = q('[role="columnheader"]');
  const weekLabelCell = q('[role="rowheader"]');
  const weekLabelTitle = weekLabelCell?.querySelector("span") ?? null;
  const workoutCard = q('[role="cell"] button, [role="cell"] [data-workout-id]');
  const sheet = q('aside[aria-label], [role="dialog"]');
  const banner = q('.calendar-view [role="status"], .activity-review-view [role="status"]');

  const rideListNav = q('nav[aria-label="Activities"], nav[aria-label*="Activities"]');
  const rideButtons = qa("button[data-ride-id]");
  const rideActive = rideButtons.find((b) => b.getAttribute("aria-current") === "true") ?? null;
  const rideIdle = rideButtons.find((b) => b.getAttribute("aria-current") !== "true") ?? null;
  const verdictCard = q("[data-coach-verdict]") ?? q('section[aria-label*="verdict" i]');
  const verdictText =
    verdictCard?.querySelector("[data-verdict-text]") ?? verdictCard?.querySelector("p") ?? null;
  const table = q("table");
  const tableTh = q("table th");
  const tableTd = q("table tbody td");
  const chartCard = q("figure");
  const chartTitle = chartCard?.querySelector("strong, figcaption") ?? null;
  const factsGrid = q("dl[aria-label]");
  const factCard = factsGrid?.querySelector(":scope > div") ?? null;
  const nextCard = q('section[aria-label="Next"], section[aria-label*="Next" i]');
  const ftpLine = q("[data-ride-ftp]");
  const powerZones = q('section[aria-label*="power zones" i], section[aria-label*="Time in" i]');
  const warnEl = q(".text-warn");
  const okEl = q(".text-ok");
  const mutedEl = q("header p, header span.text-ink-2, .text-ink-2");
  const matchCard = q("[data-match-card]");

  const candidates: Record<string, Element | null> = {
    sidebar,
    sidebarNewChatBtn: q(".new-conversation-button"),
    sidebarNavItem: navIdle,
    sidebarNavActive: navActive,
    sidebarFooter: sidebar?.querySelector(":scope > div:last-child") ?? null,
    pageHeader: header,
    pageTitle: h1,
    primaryButton: primaryBtn,
    secondaryButton: secondaryBtn,
    seasonWeekTile: seasonTile,
    calendarGrid: grid,
    dayHeader,
    weekLabelCell,
    weekLabelTitle,
    workoutCard,
    sheet,
    banner,
    rideListPane: rideListNav,
    rideListItem: rideIdle,
    rideListItemActive: rideActive,
    matchCard,
    verdictCard,
    verdictText,
    plannedDoneTable: table,
    plannedDoneTh: tableTh,
    plannedDoneTd: tableTd,
    chartCard,
    chartTitle,
    factsGrid,
    factCard,
    nextCard,
    ftpLine,
    powerZones,
    warnText: warnEl,
    okText: okEl,
    mutedText: mutedEl,
  };

  if (customOverrides) {
    for (const [role, sel] of Object.entries(customOverrides)) {
      candidates[role] = q(sel);
    }
  }

  const roles: Record<string, RoleMetrics> = {};
  for (const [role, el] of Object.entries(candidates)) {
    const measured = measure(el);
    if (measured) roles[role] = measured;
  }

  const lowContrast: ContrastFinding[] = [];
  for (const el of qa("body *")) {
    if (el.children.length > 0) continue;
    const txt = (el.textContent ?? "").trim();
    if (!txt || txt.length > 100) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.opacity === "0") continue;
    const fg = parseRgb(cs.color);
    const effBg = effectiveBg(el);
    const cr = contrast(fg, effBg);
    const fs = Number.parseFloat(cs.fontSize);
    const weight = Number.parseInt(cs.fontWeight, 10);
    const threshold = fs >= 18 || (fs >= 14 && weight >= 700) ? 3.0 : 4.5;
    if (cr !== null && cr < threshold) {
      lowContrast.push({
        text: txt.slice(0, 50),
        tag: el.tagName.toLowerCase(),
        fontSize: cs.fontSize,
        fg: toHex(fg),
        bg: toHex(effBg),
        cr,
      });
    }
  }

  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    docOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    roles,
    lowContrast: lowContrast.slice(0, 50),
  };
}

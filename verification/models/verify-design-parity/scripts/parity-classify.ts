export type DiffStatus = "MATCH" | "INTENTIONAL_TOKEN" | "DRIFT";

export const COMPARED_PROPS = [
  "fontSize",
  "lineHeight",
  "fontWeight",
  "padding",
  "margin",
  "borderRadius",
  "color",
  "backgroundColor",
] as const;

export type ComparedProp = (typeof COMPARED_PROPS)[number];

export interface LineHeights {
  readonly design: string | null;
  readonly live: string | null;
}

function parsePxList(value: string | null): number[] {
  return String(value ?? "")
    .split(/\s+/u)
    .map((part) => Number.parseFloat(part))
    .filter((num) => !Number.isNaN(num));
}

function hexDist(a: string | null, b: string | null): number {
  if (!a || !b || !a.startsWith("#") || !b.startsWith("#") || a.length !== 7 || b.length !== 7) {
    return a === b ? 0 : 999;
  }
  const dr = Number.parseInt(a.slice(1, 3), 16) - Number.parseInt(b.slice(1, 3), 16);
  const dg = Number.parseInt(a.slice(3, 5), 16) - Number.parseInt(b.slice(3, 5), 16);
  const db = Number.parseInt(a.slice(5, 7), 16) - Number.parseInt(b.slice(5, 7), 16);
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Classifies one computed property of a role. `lineHeights` is the role's
 * design and live line height, which a font-size token swap depends on.
 */
export function classifyProp(
  prop: ComparedProp,
  dVal: string | null,
  lVal: string | null,
  lineHeights: LineHeights,
): { readonly status: DiffStatus; readonly note: string } {
  if (dVal === lVal) return { status: "MATCH", note: "" };

  if (prop === "fontSize") {
    const d = Number.parseFloat(dVal ?? "");
    const l = Number.parseFloat(lVal ?? "");
    if (!Number.isNaN(d) && !Number.isNaN(l) && Math.abs(d - l) <= 0.5) {
      return { status: "MATCH", note: "" };
    }
    const tokenMaps: readonly (readonly [number, number])[] = [
      [11, 12],
      [13, 14],
      [15, 16],
    ];
    if (tokenMaps.some(([from, to]) => d === from && l === to)) {
      return { status: "INTENTIONAL_TOKEN", note: "@enduragent/ui type scale (12/14/16/20/24px)" };
    }
    if ((d === 17 || d === 18) && (l === 16 || l === 20)) {
      const dLine = Number.parseFloat(lineHeights.design ?? "");
      const lLine = Number.parseFloat(lineHeights.live ?? "");
      if (!Number.isNaN(dLine) && !Number.isNaN(lLine) && Math.abs(dLine - lLine) <= 2) {
        return {
          status: "INTENTIONAL_TOKEN",
          note: "@enduragent/ui type scale (16/20px) with line height within 2px",
        };
      }
      return {
        status: "DRIFT",
        note: `font-size ${dVal} -> ${lVal} is a token swap only while line-height stays within 2px (${lineHeights.design} -> ${lineHeights.live})`,
      };
    }
    return { status: "DRIFT", note: `font-size ${dVal} -> ${lVal}` };
  }

  if (prop === "lineHeight") {
    const d = Number.parseFloat(dVal ?? "");
    const l = Number.parseFloat(lVal ?? "");
    if (!Number.isNaN(d) && !Number.isNaN(l) && Math.abs(d - l) <= 2) {
      return { status: "MATCH", note: "" };
    }
    return { status: "DRIFT", note: `line-height ${dVal} -> ${lVal}` };
  }

  if (prop === "borderRadius") {
    const d = Number.parseFloat(dVal ?? "");
    const l = Number.parseFloat(lVal ?? "");
    if (!Number.isNaN(d) && !Number.isNaN(l) && Math.abs(d - l) <= 1) {
      return { status: "MATCH", note: "" };
    }
    if (
      ((d === 2 || d === 4) && l === 3) ||
      ((d === 5 || d === 7 || d === 8 || d === 10) && (l === 6 || l === 12))
    ) {
      return { status: "INTENTIONAL_TOKEN", note: "@enduragent/ui radii (3/6/12px)" };
    }
    return { status: "DRIFT", note: `radius ${dVal} -> ${lVal}` };
  }

  if (prop === "padding" || prop === "margin") {
    const da = parsePxList(dVal);
    const la = parsePxList(lVal);
    if (da.length === la.length && da.every((v, i) => Math.abs(v - (la[i] ?? 0)) <= 2)) {
      return { status: "MATCH", note: "" };
    }
    return { status: "DRIFT", note: `${prop} ${dVal} -> ${lVal}` };
  }

  if (prop === "color" || prop === "backgroundColor") {
    if (hexDist(dVal, lVal) <= 6) {
      return { status: "MATCH", note: dVal === lVal ? "" : "color-mix rounding (<=6 RGB)" };
    }
    if (dVal === "#8f5d12" && lVal === "#b4761e") {
      return {
        status: "INTENTIONAL_TOKEN",
        note: "known #8f5d12 -> --warn (#b4761e, pending --warn-ink)",
      };
    }
    return { status: "DRIFT", note: `${prop} ${dVal} -> ${lVal}` };
  }

  if (prop === "fontWeight") {
    if (Math.abs(Number(dVal) - Number(lVal)) <= 100) {
      return { status: "INTENTIONAL_TOKEN", note: `weight ${dVal} -> ${lVal}` };
    }
    return { status: "DRIFT", note: `weight ${dVal} -> ${lVal}` };
  }

  return { status: "DRIFT", note: `${dVal} -> ${lVal}` };
}

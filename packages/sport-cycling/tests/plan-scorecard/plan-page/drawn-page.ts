export interface DrawnWeek {
  readonly number: string;
  readonly load: string;
  readonly spoken: string;
  readonly marks: readonly string[];
  readonly height: number;
  readonly bands: readonly (readonly [string, number])[];
}

export interface DrawnPlan {
  readonly name: string;
  readonly copiedWeeks: string;
  readonly weeks: readonly DrawnWeek[];
  readonly lines: readonly (readonly string[])[];
}

const SIGNS: Readonly<Record<string, string>> = {
  "&nbsp;": " ",
  "&#39;": "'",
  "&quot;": '"',
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
};

export const textOf = (markup: string): string =>
  markup
    .replace(/<\/(?:li|p|h\d|summary)>/gu, " ")
    .replace(/<[^>]*>/gu, "")
    .replace(/&[a-z0-9#]+;/gu, (sign) => SIGNS[sign] ?? sign)
    .replace(/\s+/gu, " ")
    .trim();

const allIn = (markup: string, pattern: RegExp): string[][] =>
  [...markup.matchAll(pattern)].map((found) => found.slice(1));

function onlyIn(markup: string, pattern: RegExp): string {
  const found = allIn(markup, pattern);
  if (found.length !== 1)
    throw new Error(`Found ${found.length} times instead of once: ${pattern}`);
  return found[0][0];
}

const rowsIn = (table: string): string[][] =>
  allIn(table, /<tr>([\s\S]*?)<\/tr>/gu).map(([row]) =>
    allIn(row, /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gu).map(([cell]) => textOf(cell)),
  );

function weekIn(markup: string): DrawnWeek {
  const bands = allIn(markup, /<div class="band (\w+)" style="height:([\d.]+)%">/gu);
  return {
    number: onlyIn(markup, /<span class="unseen">Week <\/span>(\d+)<\/span>/gu),
    load: textOf(onlyIn(markup, /<span aria-hidden="true">([^<]*)<\/span>/gu)),
    spoken: textOf(onlyIn(markup, /<span class="unseen">(Load[^<]*)<\/span>/gu)),
    marks: allIn(markup, /<span class="mark (\w+)">([^<]*)<\/span>/gu).map(
      ([look, text]) => `${look}: ${textOf(text)}`,
    ),
    height: Number(onlyIn(markup, /<div class="bar" style="height:([\d.]+)%">/gu)),
    bands: bands.map(([band, height]) => [band, Number(height)]),
  };
}

export const plansOn = (page: string): DrawnPlan[] =>
  page
    .split(/<section class="card" id="plan-\d+"/u)
    .slice(1)
    .map((markup) => ({
      name: textOf(onlyIn(markup, /<h2[^>]*>([\s\S]*?)<\/h2>/gu)),
      copiedWeeks: textOf(onlyIn(markup, /<p class="headline">[^<]*<strong>([^<]*)<\/strong>/gu)),
      weeks: markup
        .split('<li class="week">')
        .slice(1)
        .map((week) => weekIn(week.split("</li>")[0])),
      lines: rowsIn(onlyIn(markup, /<table class="week-list">([\s\S]*?)<\/table>/gu)).slice(1),
    }));

export const overviewOn = (page: string): string[][] =>
  rowsIn(onlyIn(page, /aria-label="The plans on this page">([\s\S]*?)<\/section>/gu)).slice(1);

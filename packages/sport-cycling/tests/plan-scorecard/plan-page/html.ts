const ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const escaped = (text: string) => text.replace(/[&<>"']/gu, (sign) => ENTITIES[sign]);

type HtmlValue = string | number | null | Html | readonly Html[];

function markupOf(value: HtmlValue): string {
  if (value === null) return "";
  if (value instanceof Html) return value.markup;
  if (typeof value === "string" || typeof value === "number") return escaped(`${value}`);
  return value.map(({ markup }) => markup).join("");
}

export class Html {
  private constructor(readonly markup: string) {}

  static of(parts: TemplateStringsArray, ...values: readonly HtmlValue[]): Html {
    return new Html(
      parts.map((part, index) => `${part}${markupOf(values[index] ?? null)}`).join(""),
    );
  }
}

export const html = Html.of;

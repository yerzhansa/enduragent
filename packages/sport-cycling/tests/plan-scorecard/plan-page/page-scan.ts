const STYLE_SHEET = /<style>[\s\S]*?<\/style>/gu;
const TAG = /<!doctype html>|<\/?[a-z][a-z0-9]*(?:\s+[a-z-]+="[^"<>]*")*\s*\/?>/gu;
const ENTITY = /&(?:amp|lt|gt|quot|nbsp|#39);/gu;
const SIGNS_THAT_NEED_ESCAPING = /[<>&"']/u;

const THAT_LOADS: readonly RegExp[] = [
  /<(?:script|link|img|iframe|frame|object|embed|video|audio|source|track|image|use|base|form)\b/giu,
  /\s(?:src|srcset|poster|data|action|formaction|background|ping|xlink:href)\s*=/giu,
  /\shref\s*=\s*(?!"#)/giu,
  /\son[a-z]+\s*=/giu,
  /http-equiv\s*=\s*"?refresh/giu,
  /url\(\s*(?!["']?#)/giu,
  /@import|image-set\(/giu,
];

export const tagsIn = (page: string): string[] => page.match(TAG) ?? [];

export function thingsThatLoad(page: string): string[] {
  const markup = [...tagsLeniently(page), ...(page.match(STYLE_SHEET) ?? [])].join("\n");
  return THAT_LOADS.flatMap((pattern) => markup.match(pattern) ?? []).map((found) => found.trim());
}

function tagsLeniently(page: string): string[] {
  return page.replace(STYLE_SHEET, "").match(/<[^>]*>?/gu) ?? [];
}

export function unescapedTexts(page: string): string[] {
  return page
    .replace(STYLE_SHEET, "")
    .replace(TAG, "\n")
    .replace(ENTITY, "")
    .split("\n")
    .map((text) => text.trim())
    .filter((text) => SIGNS_THAT_NEED_ESCAPING.test(text));
}

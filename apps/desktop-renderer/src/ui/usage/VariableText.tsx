import type { ReactElement, ReactNode } from "react";

function firstVariable(
  text: string,
  variables: readonly string[],
): { readonly variable: string; readonly at: number } | undefined {
  let first: { readonly variable: string; readonly at: number } | undefined;
  for (const variable of variables) {
    const at = variable.length === 0 ? -1 : text.indexOf(variable);
    if (at >= 0 && (first === undefined || at < first.at)) first = { variable, at };
  }
  return first;
}

export function VariableText(props: {
  readonly text: string;
  readonly variables: readonly string[];
  readonly mono: boolean;
}): ReactElement {
  if (!props.mono) return <>{props.text}</>;
  const parts: ReactNode[] = [];
  let rest = props.text;
  let hit = firstVariable(rest, props.variables);
  while (hit !== undefined) {
    parts.push(rest.slice(0, hit.at));
    parts.push(
      <span key={parts.length} className="font-mono">
        {hit.variable}
      </span>,
    );
    rest = rest.slice(hit.at + hit.variable.length);
    hit = firstVariable(rest, props.variables);
  }
  parts.push(rest);
  return <>{parts}</>;
}

import type { ReactElement } from "react";

export function VariableText(props: {
  readonly text: string;
  readonly variable: string;
  readonly mono: boolean;
}): ReactElement {
  const at = props.text.indexOf(props.variable);
  if (!props.mono || at < 0) return <>{props.text}</>;
  return (
    <>
      {props.text.slice(0, at)}
      <span className="font-mono">{props.variable}</span>
      {props.text.slice(at + props.variable.length)}
    </>
  );
}

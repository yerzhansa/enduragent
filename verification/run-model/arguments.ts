import type { ModelSpec } from "./options.ts";
import { Stop } from "./stop.ts";

export interface Arguments {
  readonly model: string | undefined;
  readonly traceRule: string | undefined;
  readonly confirm: boolean;
}

export function parseArguments(
  argv: readonly string[],
  models: readonly Pick<ModelSpec, "name" | "rules">[],
): Arguments {
  let model: string | undefined;
  let traceRule: string | undefined;
  let confirm = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--model") {
      if (i + 1 >= argv.length) throw new Stop(1, "--model requires a model name.");
      model = argv[++i];
    } else if (arg === "--trace") {
      if (i + 1 >= argv.length) throw new Stop(1, "--trace requires a rule name.");
      traceRule = argv[++i];
    } else if (arg === "--confirm") {
      confirm = true;
    } else {
      throw new Stop(1, `Unknown argument ${arg}. Use --model NAME, --trace RULE, or --confirm.`);
    }
  }
  if (confirm && (model !== undefined || traceRule !== undefined)) {
    throw new Stop(1, "--confirm checks every model and rule; run it without --model or --trace.");
  }
  const modelNames = models.map((entry) => entry.name);
  if (model !== undefined && !modelNames.includes(model)) {
    throw new Stop(1, `No model named ${model}. Models: ${modelNames.join(", ")}`);
  }
  const ruleNames = models.flatMap((entry) => entry.rules.map((rule) => rule.name));
  if (traceRule !== undefined && !ruleNames.includes(traceRule)) {
    throw new Stop(1, `No rule named ${traceRule}. Rules: ${ruleNames.join(", ")}`);
  }
  return { model, traceRule, confirm };
}

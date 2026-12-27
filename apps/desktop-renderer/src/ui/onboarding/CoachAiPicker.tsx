import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, cn, InfoTooltip } from "@enduragent/ui";
import { ExternalLink } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { ClaudeCliState } from "../../onboarding/constants";
import type { SetupLane } from "../../onboarding/lanes";
import type { UsageControlId } from "../../usage-events/control-ids";
import { focusFirstOwnLane, OwnAiHeading } from "../free-coach/FreeCoachChoice";
import { COACH_AI_PICKER_COPY } from "./copy";
import { SETUP_LINK_BUTTON } from "./SetupCard";
import { moveFocus } from "../focus-landing";

export type CoachAiOption = Extract<SetupLane, "claude-cli" | "openrouter" | "openai-codex">;

const LABELS: Readonly<Record<CoachAiOption, string>> = {
  "claude-cli": "Claude Code",
  openrouter: "OpenRouter",
  "openai-codex": "ChatGPT",
};

const USE_USAGE: Readonly<Record<CoachAiOption, UsageControlId>> = {
  "claude-cli": "setup.ai.use-claude",
  openrouter: "setup.ai.sign-in-openrouter",
  "openai-codex": "setup.ai.sign-in-chatgpt",
};

export function claudeCliFound(state: ClaudeCliState | null): boolean {
  return state !== null && state !== "absent-binary" && state !== "disabled";
}

export function coachAiOptions(input: {
  readonly offered: readonly SetupLane[];
  readonly claudeFound: boolean;
}): readonly CoachAiOption[] {
  const order: readonly CoachAiOption[] = ["claude-cli", "openrouter", "openai-codex"];
  return order.filter(
    (option) => input.offered.includes(option) && (option !== "claude-cli" || input.claudeFound),
  );
}

export function CoachAiPicker(props: {
  readonly options: readonly CoachAiOption[];
  readonly apiKeyOffered: boolean;
  readonly freeCoach?: ReactNode;
  readonly freeCoachLeads?: boolean;
  readonly focusFirstLane?: number;
  readonly disabled: boolean;
  readonly onUse: (option: CoachAiOption) => void;
  readonly onApiKey: () => void;
  readonly onCancel: () => void;
  readonly className?: string;
}): ReactElement {
  const { say } = usePhrasebook();
  const name = useId();
  const titleId = useId();
  const [chosen, setChosen] = useState<CoachAiOption | undefined>(undefined);
  const selected =
    chosen !== undefined && props.options.includes(chosen) ? chosen : props.options[0];
  const group = useRef<HTMLFieldSetElement>(null);
  const freezeDefault = (): void => {
    if (chosen === undefined) setChosen(selected);
  };

  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (slot.current?.contains(document.activeElement) === true || chosen !== undefined) return;
    moveFocus(
      group.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked') ?? null,
      {
        leaving: group.current,
      },
    );
  }, [chosen, selected]);
  useEffect(() => {
    if ((props.focusFirstLane ?? 0) > 0) focusFirstOwnLane(group.current);
  }, [props.focusFirstLane]);
  const withFreeCoach = props.freeCoach !== undefined && props.freeCoach !== null;
  const freeCoachLeads = withFreeCoach && props.freeCoachLeads !== false;
  const recommended = !withFreeCoach && !props.options.includes("claude-cli");
  const copy = COACH_AI_PICKER_COPY;

  const hint = (option: CoachAiOption): string =>
    say(
      option === "claude-cli"
        ? copy.claudeHint
        : option === "openrouter"
          ? copy.openRouterHint
          : copy.chatGptHint,
    );
  const badge = (option: CoachAiOption): string | null =>
    option === "claude-cli"
      ? say(copy.claudeBadge)
      : option === "openrouter" && recommended
        ? say(copy.openRouterBadge)
        : null;
  const action = (option: CoachAiOption): ReactElement => (
    <div className="ml-[26px] flex items-center gap-1">
      <Button
        type="button"
        variant={freeCoachLeads ? "outline" : "default"}
        size="sm"
        data-usage={USE_USAGE[option]}
        disabled={props.disabled}
        onClick={() => props.onUse(option)}
      >
        {say(
          option === "claude-cli"
            ? copy.claudeAction
            : option === "openrouter"
              ? copy.openRouterAction
              : copy.chatGptAction,
        )}
        {option === "openrouter" ? <ExternalLink aria-hidden="true" /> : null}
      </Button>
      {option === "openrouter" ? (
        <InfoTooltip
          label={say(copy.openRouterInfoTitle)}
          title={say(copy.openRouterInfoTitle)}
          side="right"
        >
          <ol className="m-0 mb-1.5 list-decimal pl-4">
            {copy.openRouterInfoSteps.map((step) => (
              <li key={step.key}>{say(step)}</li>
            ))}
          </ol>
          {say(copy.openRouterInfoNote)}
        </InfoTooltip>
      ) : null}
    </div>
  );

  return (
    <fieldset
      ref={group}
      className={cn(
        "m-0 mb-3 ml-[30px] flex min-w-0 flex-col gap-2 rounded-ctl border-0 bg-sunk p-3",
        props.className,
      )}
      data-setup-panel="ai-picker"
      aria-labelledby={titleId}
      onPointerDownCapture={freezeDefault}
      onKeyDownCapture={freezeDefault}
    >
      <legend id={titleId} className="mb-2 float-left w-full p-0 text-xs font-medium text-ink-2">
        {say(copy.title)}
      </legend>
      {withFreeCoach ? (
        <>
          <div ref={slot} className="min-w-0">
            {props.freeCoach}
          </div>
          <OwnAiHeading />
        </>
      ) : null}
      {props.options.map((option) => {
        const isSelected = option === selected;
        const optionBadge = badge(option);
        const dimmed = withFreeCoach && props.disabled;
        return (
          <div
            key={option}
            className={cn(
              "flex flex-col gap-2.5 rounded-ctl border bg-surface p-3",
              isSelected ? "border-primary" : "border-line",
              dimmed && "opacity-64",
            )}
            data-coach-ai-option={option}
            data-selected={isSelected ? "" : undefined}
            aria-disabled={dimmed ? true : undefined}
          >
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="radio"
                data-usage="setup.ai.select-option"
                name={name}
                value={option}
                checked={isSelected}
                disabled={props.disabled}
                onChange={() => setChosen(option)}
                className="mt-0.5 size-4 flex-none accent-primary"
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex items-center gap-2 text-sm font-medium text-ink">
                  {LABELS[option]}
                  {optionBadge === null ? null : (
                    <span className="inline-flex h-5 items-center rounded-chip bg-accent px-1.5 text-xs font-medium text-accent-foreground">
                      {optionBadge}
                    </span>
                  )}
                </span>
                <span className="text-xs text-ink-2">{hint(option)}</span>
              </span>
            </label>
            {isSelected ? action(option) : null}
          </div>
        );
      })}
      <div className="flex items-center justify-between gap-3 pt-0.5">
        {props.apiKeyOffered ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            className={cn(SETUP_LINK_BUTTON, "mt-0")}
            data-usage="setup.ai.use-api-key"
            disabled={props.disabled}
            onClick={props.onApiKey}
          >
            {say(copy.apiKeyInstead)}
          </Button>
        ) : (
          <span />
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-usage="setup.ai.close-picker"
          disabled={withFreeCoach && props.disabled}
          onClick={props.onCancel}
        >
          {say("common.cancel")}
        </Button>
      </div>
    </fieldset>
  );
}

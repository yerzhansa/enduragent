import { Menu } from "@base-ui/react/menu";
import type { Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { buttonVariants, cn } from "@enduragent/ui";
import { Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement, type Ref } from "react";
import { freeCoachView, googleEntry } from "../../free-coach/view";
import type { SetupLane } from "../../onboarding/lanes";
import { useEnduragentStore } from "../../state/store";
import { FREE_COACH_COPY } from "../free-coach/copy";
import { freeCoachChosen } from "../free-coach/FreeCoachChoice";
import {
  AI_TRIGGER_LABELS,
  CLAUDE_CLI_RECHECK_LABEL,
  freeCoachMenuHint,
  SETUP_LANE_LABELS,
  SETUP_LANE_MENU_HINTS,
  SETUP_MENU_LABEL,
} from "./copy";
import { followFocus } from "../focus-landing";

const MENU_ITEM_CLASS =
  "relative flex w-full cursor-pointer items-start rounded-md py-[7px] pr-[29px] pl-[9px] text-left text-ink outline-none data-highlighted:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)]";

const MENU_ACTION_CLASS =
  "mt-1.5 cursor-pointer text-xs font-medium text-ink-2 underline underline-offset-[3px] outline-none data-highlighted:text-ink";

const GROUP_LABEL_CLASS = "px-[9px] pt-1.5 pb-1 text-xs font-medium text-ink-2";

const OWN_AI_ITEM = '[data-setup-menu="ai"] [data-own-ai]';

function useOwnAiRequest(disabled: boolean, open: () => void): void {
  const requested = useEnduragentStore(
    (state) => state.freeCoachOwnAiRequested && state.activeView === "settings",
  );
  const consume = useEnduragentStore((state) => state.consumeFreeCoachOwnAiRequest);
  useEffect(() => {
    if (!requested || disabled) return;
    consume();
    open();
  }, [requested, disabled]);
}

export function AiLaneMenu(props: {
  readonly triggerRef: Ref<HTMLButtonElement>;
  readonly disabled: boolean;
  readonly providerShown: boolean;
  readonly lane: SetupLane | null;
  readonly lanes: readonly SetupLane[];
  readonly note: Message | null;
  readonly label?: Message;
  readonly onChoose: (lane: SetupLane) => void;
  readonly onRecheckClaudeCli: () => void;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const { disabled, providerShown, lane, note } = props;
  const freeCoach = useEnduragentStore(freeCoachView);
  const freeCoachActions = useEnduragentStore((state) => state.freeCoachActions);
  const [open, setOpen] = useState(false);
  const focusOwnAi = useRef(false);
  useOwnAiRequest(disabled, () => {
    focusOwnAi.current = true;
    setOpen(true);
  });
  const ownLanes = props.lanes.filter((entry) => entry !== "free-coach");
  const freeCoachOffered = ownLanes.length !== props.lanes.length;

  const item = (entry: SetupLane): ReactElement => {
    const free = entry === "free-coach";
    return (
      <Menu.RadioItem
        key={entry}
        value={entry}
        data-lane={entry}
        data-usage="setup.ai.choose-lane"
        data-own-ai={free || !freeCoachOffered ? undefined : ""}
        closeOnClick
        disabled={disabled || (free && googleEntry(freeCoach) === "disabled")}
        className={MENU_ITEM_CLASS}
        onClick={() => {
          if (!free) props.onChoose(entry);
          else if (lane !== "free-coach" || !freeCoach.keyStored) {
            if (freeCoachActions !== null) freeCoachChosen("settings");
            freeCoachActions?.signIn();
          }
        }}
      >
        <span className="min-w-0 flex-1">
          <b className="block text-sm font-medium">
            {entry === "claude-cli" || entry === "openrouter" || free
              ? SETUP_LANE_LABELS[entry]
              : say(entry === "openai-codex" ? "setup.ai.lane.chatgpt" : "setup.ai.lane.apiKey", {
                  chatgpt: "ChatGPT",
                })}
          </b>
          <i className="mt-px block text-xs text-ink-2 not-italic">
            {entry === "api-key"
              ? say("setup.ai.laneHint.apiKey", { providers: format.number(9) })
              : say(free ? freeCoachMenuHint(freeCoach) : SETUP_LANE_MENU_HINTS[entry])}
          </i>
        </span>
        <span className="absolute top-2 right-[9px] grid size-[15px] place-items-center text-ok">
          <Menu.RadioItemIndicator>
            <Check size={11} strokeWidth={3.2} aria-hidden="true" />
          </Menu.RadioItemIndicator>
        </span>
      </Menu.RadioItem>
    );
  };

  return (
    <Menu.Root
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(opened) => {
        if (!opened || !focusOwnAi.current) return;
        focusOwnAi.current = false;
        const own = document.querySelector<HTMLElement>(OWN_AI_ITEM);
        followFocus(own, own?.closest('[data-setup-menu="ai"]') ?? null);
      }}
    >
      <Menu.Trigger
        ref={props.triggerRef}
        data-setup-trigger="ai"
        data-usage="setup.ai.open-menu"
        disabled={disabled}
        aria-label={
          props.label !== undefined
            ? undefined
            : providerShown
              ? say(AI_TRIGGER_LABELS.set)
              : say(AI_TRIGGER_LABELS.unset)
        }
        className={cn(
          buttonVariants({
            variant: providerShown ? "ghost" : "outline",
            size: "sm",
          }),
        )}
      >
        {props.label !== undefined
          ? say(props.label)
          : providerShown
            ? say("setup.ai.change")
            : say("setup.ai.choose")}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={6}>
          <Menu.Popup
            data-setup-menu="ai"
            className="w-[262px] rounded-md border border-line-2 bg-surface p-[5px] shadow-elev-3"
          >
            <Menu.RadioGroup value={lane}>
              <Menu.GroupLabel className={GROUP_LABEL_CLASS}>
                {say(SETUP_MENU_LABEL)}
              </Menu.GroupLabel>
              {freeCoachOffered ? item("free-coach") : ownLanes.map(item)}
            </Menu.RadioGroup>
            {freeCoachOffered ? (
              <Menu.RadioGroup value={lane}>
                <Menu.GroupLabel className={cn(GROUP_LABEL_CLASS, "mt-[9px]")}>
                  {say(FREE_COACH_COPY.ownAi)}
                </Menu.GroupLabel>
                {ownLanes.map(item)}
              </Menu.RadioGroup>
            ) : null}
            {note === null ? null : (
              <div className="mt-1 border-t border-line px-[9px] pt-2 pb-1">
                <p data-setup-note="claude-cli" className="text-xs leading-normal text-ink-2">
                  {say(note)}
                </p>
                <Menu.Item
                  disabled={disabled}
                  className={MENU_ACTION_CLASS}
                  data-usage="setup.ai.recheck-claude"
                  onClick={() => {
                    props.onRecheckClaudeCli();
                  }}
                >
                  {say(CLAUDE_CLI_RECHECK_LABEL)}
                </Menu.Item>
              </div>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

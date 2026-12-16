import { Menu } from "@base-ui/react/menu";
import type { Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { buttonVariants, cn } from "@enduragent/ui";
import { Check } from "lucide-react";
import type { ReactElement, Ref } from "react";
import type { SetupLane } from "../../onboarding/lanes";
import {
  AI_TRIGGER_LABELS,
  CLAUDE_CLI_RECHECK_LABEL,
  SETUP_LANE_LABELS,
  SETUP_LANE_MENU_HINTS,
  SETUP_MENU_LABEL,
} from "./copy";

const MENU_ITEM_CLASS =
  "relative flex w-full cursor-pointer items-start rounded-md py-[7px] pr-[29px] pl-[9px] text-left text-ink outline-none data-highlighted:bg-[color-mix(in_srgb,var(--ink)_7%,transparent)]";

const MENU_ACTION_CLASS =
  "mt-1.5 cursor-pointer text-xs font-medium text-ink-2 underline underline-offset-[3px] outline-none data-highlighted:text-ink";

export function AiLaneMenu(props: {
  readonly triggerRef: Ref<HTMLButtonElement>;
  readonly disabled: boolean;
  readonly providerShown: boolean;
  readonly lane: SetupLane | null;
  readonly lanes: readonly SetupLane[];
  readonly note: Message | null;
  readonly onChoose: (lane: SetupLane) => void;
  readonly onRecheckClaudeCli: () => void;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const { disabled, providerShown, lane, note } = props;
  return (
    <Menu.Root>
      <Menu.Trigger
        ref={props.triggerRef}
        data-setup-trigger="ai"
        disabled={disabled}
        aria-label={providerShown ? say(AI_TRIGGER_LABELS.set) : say(AI_TRIGGER_LABELS.unset)}
        className={cn(
          buttonVariants({
            variant: providerShown ? "ghost" : "outline",
            size: "sm",
          }),
        )}
      >
        {providerShown ? say("setup.ai.change") : say("setup.ai.choose")}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={6}>
          <Menu.Popup
            data-setup-menu="ai"
            className="w-[262px] rounded-md border border-line-2 bg-surface p-[5px] shadow-elev-3"
          >
            <Menu.RadioGroup value={lane}>
              <Menu.GroupLabel className="px-[9px] pt-1.5 pb-1 text-xs font-medium text-ink-2">
                {say(SETUP_MENU_LABEL)}
              </Menu.GroupLabel>
              {props.lanes.map((entry) => (
                <Menu.RadioItem
                  key={entry}
                  value={entry}
                  data-lane={entry}
                  closeOnClick
                  disabled={disabled}
                  className={MENU_ITEM_CLASS}
                  onClick={() => {
                    props.onChoose(entry);
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <b className="block text-sm font-medium">
                      {entry === "claude-cli" || entry === "openrouter"
                        ? SETUP_LANE_LABELS[entry]
                        : say(
                            entry === "openai-codex"
                              ? "setup.ai.lane.chatgpt"
                              : "setup.ai.lane.apiKey",
                            { chatgpt: "ChatGPT" },
                          )}
                    </b>
                    <i className="mt-px block text-xs text-ink-2 not-italic">
                      {entry === "api-key"
                        ? say("setup.ai.laneHint.apiKey", { providers: format.number(9) })
                        : say(SETUP_LANE_MENU_HINTS[entry])}
                    </i>
                  </span>
                  <span className="absolute top-2 right-[9px] grid size-[15px] place-items-center text-ok">
                    <Menu.RadioItemIndicator>
                      <Check size={11} strokeWidth={3.2} aria-hidden="true" />
                    </Menu.RadioItemIndicator>
                  </span>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            {note === null ? null : (
              <div className="mt-1 border-t border-line px-[9px] pt-2 pb-1">
                <p data-setup-note="claude-cli" className="text-xs leading-normal text-ink-2">
                  {say(note)}
                </p>
                <Menu.Item
                  disabled={disabled}
                  className={MENU_ACTION_CLASS}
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

import type { PlanCreationCardModel } from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { Button } from "@enduragent/ui";
import type { LimitsEditor } from "../../../coach-chat/plan-creation";
import { setupReady, typedWordsBlock } from "../../../state/onboarding-slice";
import { useEnduragentStore } from "../../../state/store";
import { KeepFocusButton } from "../../kit-next/keep-focus";
import { RemovableChip } from "../../kit/RemovableChip";
import { basePlanNote, draftTitle, draftTotals } from "./draft-text";
import { limitText } from "./limit-text";
import { SectionLabel, StepFooter, usePlanCreation } from "./parts";
import type { PlanCreationText } from "./text";
import { landFocus } from "../../focus-landing";

const QUICK_ADDS: readonly (readonly [CatalogKey, CatalogKey])[] = [
  ["coachChat.planCreation.limits.quickNoHard", "coachChat.planCreation.limits.seedNoHard"],
  ["coachChat.planCreation.limits.quickAway", "coachChat.planCreation.limits.seedAway"],
  ["coachChat.planCreation.limits.quickGroupRide", "coachChat.planCreation.limits.seedGroupRide"],
  ["coachChat.planCreation.limits.quickMaxTime", "coachChat.planCreation.limits.seedMaxTime"],
];

export function LimitsDraftSummary(props: {
  readonly model: PlanCreationCardModel;
  readonly editor: LimitsEditor;
  readonly text: PlanCreationText;
}): ReactElement | null {
  const { say, whole } = props.text;
  const preview = props.editor.preview;
  if (preview === null) return null;
  const count = props.editor.rules.length;
  const baseNote = preview.kind === "draft" ? basePlanNote(props.text, preview.draft) : null;
  return (
    <article
      aria-label={say("coachChat.planCreation.limits.summaryLabel")}
      className="rounded-card border border-line bg-surface p-4"
      data-parity="limits.draft-summary"
    >
      <div className="flex items-center gap-2">
        <SectionLabel>{say("coachChat.planCreation.draft.eyebrow")}</SectionLabel>
        <span className="flex-1" />
        {count === 0 ? null : (
          <span className="text-xs leading-4 font-medium text-ok">
            {say("coachChat.planCreation.limits.updated", { count, limits: whole(count) })}
          </span>
        )}
      </div>
      {preview.kind === "draft" ? (
        <>
          <div className="mt-1 text-base leading-6 font-medium">
            {draftTitle(props.text, props.model, preview.draft)}
          </div>
          {baseNote === null ? null : (
            <p className="mt-1 mb-0 text-xs leading-4 [overflow-wrap:anywhere] text-ink">
              {baseNote}
            </p>
          )}
          <div className="mt-1 text-xs leading-4 text-ink-2">
            {draftTotals(props.text, preview.draft)}
          </div>
        </>
      ) : (
        <p className="mt-1 mb-0 text-xs leading-4 text-ink-2">
          {props.text.explain(preview.explanation)}
        </p>
      )}
    </article>
  );
}

export function LimitsStep(props: {
  readonly model: PlanCreationCardModel;
  readonly editor: LimitsEditor | null;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
}): ReactElement {
  const { say, whole } = props.text;
  const flow = usePlanCreation();
  const canDrain = useEnduragentStore(setupReady);
  const block = useEnduragentStore(typedWordsBlock);
  const editor = props.editor;
  const [draftText, setDraftText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const reading = editor?.reading === true;
  const wasReading = useRef(false);
  useEffect(() => {
    if (wasReading.current && !reading && editor?.readFailed === false) setDraftText("");
    wasReading.current = reading;
  }, [reading, editor?.readFailed]);
  const rules = editor?.rules ?? [];
  const busy = props.disabled || editor === null || reading;
  const typed = /\S/u.test(draftText);
  const readable = canDrain && typed;
  const read = (): void => {
    if (readable) flow.readLimits(draftText);
  };
  const failedWords = editor?.readFailed === true && draftText === editor.lastRead;
  const starter = QUICK_ADDS.some(([, seed]) => say(seed) === draftText);
  const wordsWait = readable && !failedWords && !starter;
  const needsWorkingAi = block === "none-works" && typed && !starter && !reading;
  const secondary = rules.length === 0 && !wordsWait && !reading;
  return (
    <>
      <div className="px-4 pt-1">
        <label htmlFor={fieldId} className="sr-only">
          {say("coachChat.planCreation.limits.field")}
        </label>
        <div className="flex items-center gap-2 rounded-ctl border border-line-2 py-1 pr-1 pl-3 focus-within:border-ring">
          <input
            ref={field}
            id={fieldId}
            value={draftText}
            maxLength={2000}
            placeholder={say("coachChat.planCreation.limits.placeholder")}
            disabled={props.disabled || editor === null}
            data-parity="limits.field"
            onChange={(event) => setDraftText(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              read();
            }}
            className="h-7.5 min-w-0 flex-1 border-0 bg-transparent text-sm leading-5 text-ink outline-none"
          />
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="border-line-2 bg-surface text-ink-2"
            data-usage="plan-creation.limits.add"
            disabled={busy || !readable}
            onClick={read}
          >
            {say("coachChat.planCreation.limits.add")}
          </Button>
        </div>
      </div>
      {block === "choose-below" ? (
        <p className="mx-4 mt-2 mb-0 text-xs leading-4 text-ink-2" data-parity="limits.needs-ai">
          {say("coachChat.planCreation.limits.needsAi")}
        </p>
      ) : null}
      {needsWorkingAi ? (
        <p
          className="mx-4 mt-2 mb-0 text-xs leading-4 text-ink-2"
          data-parity="limits.needs-working-ai"
        >
          {say("coachChat.planCreation.limits.needsWorkingAi")}
        </p>
      ) : null}
      {editor?.readFailed === true ? (
        <p role="alert" className="mx-4 mt-2 mb-0 text-xs leading-4 text-danger">
          {say("coachChat.planCreation.limits.readFailed")}
        </p>
      ) : null}
      {rules.length === 0 ? null : (
        <>
          <div
            role="list"
            aria-label={say("coachChat.planCreation.limits.list")}
            className="flex flex-wrap gap-2 px-4 pt-3 pb-1"
            data-parity="limits.chips"
          >
            {rules.map((rule, index) => {
              const label = limitText(props.text, rule);
              return (
                <RemovableChip
                  key={`${index}:${JSON.stringify(rule)}`}
                  data-parity="limits.chip"
                  removeLabel={say("coachChat.planCreation.limits.remove", { limit: label })}
                  disabled={busy}
                  onRemove={() => flow.removeLimit(index)}
                >
                  {label}
                </RemovableChip>
              );
            })}
          </div>
          <p className="mx-4 mt-1 mb-0 text-xs leading-4 text-ink-2">
            {say("coachChat.planCreation.limits.kept")}
          </p>
        </>
      )}
      {editor === null || editor.unmatched.length === 0 ? null : (
        <p className="mx-4 mt-2 mb-0 text-xs leading-4 text-ink-2" data-parity="limits.not-used">
          {say("coachChat.planCreation.limits.notUsed", {
            text: props.text.calendar.list(editor.unmatched),
          })}
        </p>
      )}
      <div className="flex flex-wrap gap-2 px-4 pt-3" data-parity="limits.quick-add">
        {QUICK_ADDS.map(([label, seed]) => (
          <button
            key={label}
            type="button"
            data-usage="plan-creation.limits.quick-add"
            disabled={props.disabled || editor === null}
            onClick={() => {
              setDraftText(say(seed));
              queueMicrotask(() => landFocus(field.current));
            }}
            className="h-7 rounded-full border border-dashed border-line-2 bg-surface px-2.5 text-xs leading-4 text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default"
          >
            {say(label)}
          </button>
        ))}
      </div>
      <div className="mt-3">
        <StepFooter
          note={
            rules.length === 0
              ? undefined
              : say("coachChat.planCreation.limits.added", {
                  count: rules.length,
                  limits: whole(rules.length),
                })
          }
        >
          <KeepFocusButton
            type="button"
            variant={secondary ? "outline" : "default"}
            className={secondary ? "border-line-2 bg-surface" : undefined}
            data-usage="plan-creation.limits.continue"
            disabled={busy}
            onClick={(event) => {
              const secondClickOfADoubleClick = event.detail > 1;
              if (secondClickOfADoubleClick) return;
              if (wordsWait) read();
              else flow.confirmLimits();
            }}
          >
            {reading
              ? say("coachChat.planCreation.limits.reading")
              : wordsWait
                ? say("coachChat.planCreation.limits.addFirst")
                : rules.length === 0
                  ? say("coachChat.planCreation.limits.skip")
                  : say("coachChat.planCreation.continue")}
          </KeepFocusButton>
        </StepFooter>
      </div>
    </>
  );
}

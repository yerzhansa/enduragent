import type { PlanCreationCardModel } from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { Button } from "@enduragent/ui";
import type { PlanCreationLimitsEditor } from "../../../chat/plan-creation-flow";
import { setupReady } from "../../../state/onboarding-slice";
import { useEnduragentStore } from "../../../state/store";
import { RemovableChip } from "../../kit/RemovableChip";
import { draftTitle, draftTotals } from "./draft-text";
import { limitText } from "./limit-text";
import { SectionLabel, StepFooter } from "./parts";
import type { PlanCreationText } from "./text";

const QUICK_ADDS: readonly (readonly [CatalogKey, CatalogKey])[] = [
  ["chat.planCreation.limits.quickNoHard", "chat.planCreation.limits.seedNoHard"],
  ["chat.planCreation.limits.quickAway", "chat.planCreation.limits.seedAway"],
  ["chat.planCreation.limits.quickGroupRide", "chat.planCreation.limits.seedGroupRide"],
  ["chat.planCreation.limits.quickMaxTime", "chat.planCreation.limits.seedMaxTime"],
];

export function LimitsDraftSummary(props: {
  readonly model: PlanCreationCardModel;
  readonly editor: PlanCreationLimitsEditor;
  readonly text: PlanCreationText;
}): ReactElement | null {
  const { say, whole } = props.text;
  const preview = props.editor.preview;
  if (preview === null) return null;
  const count = props.editor.rules.length;
  return (
    <article
      aria-label={say("chat.planCreation.limits.summaryLabel")}
      className="rounded-card border border-line bg-surface p-4"
      data-parity="limits.draft-summary"
    >
      <div className="flex items-center gap-2">
        <SectionLabel>{say("chat.planCreation.draft.eyebrow")}</SectionLabel>
        <span className="flex-1" />
        {count === 0 ? null : (
          <span className="text-xs leading-4 font-medium text-ok">
            {say("chat.planCreation.limits.updated", { count, limits: whole(count) })}
          </span>
        )}
      </div>
      {preview.kind === "draft" ? (
        <>
          <div className="mt-1 text-base leading-6 font-medium">
            {draftTitle(props.text, props.model, preview.draft)}
          </div>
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
  readonly editor: PlanCreationLimitsEditor | null;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
}): ReactElement {
  const { say, whole } = props.text;
  const actions = useEnduragentStore((state) => state.chatActions);
  const canDrain = useEnduragentStore(setupReady);
  const chooseAi = useEnduragentStore((state) => state.requestCoachAiChooser);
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
  const read = (): void => {
    if (canDrain && /\S/u.test(draftText)) actions?.readPlanCreationLimits(draftText);
  };
  return (
    <>
      <div className="px-4 pt-1">
        <label htmlFor={fieldId} className="sr-only">
          {say("chat.planCreation.limits.field")}
        </label>
        <div className="flex items-center gap-2 rounded-ctl border border-line-2 py-1 pr-1 pl-3 focus-within:border-ring">
          <input
            ref={field}
            id={fieldId}
            value={draftText}
            maxLength={2000}
            placeholder={say("chat.planCreation.limits.placeholder")}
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
            disabled={busy || !canDrain || !/\S/u.test(draftText)}
            onClick={read}
          >
            {reading
              ? say("chat.planCreation.limits.reading")
              : say("chat.planCreation.limits.add")}
          </Button>
        </div>
      </div>
      {canDrain ? null : (
        <div className="mx-4 mt-2 flex flex-wrap items-center gap-2" data-parity="limits.needs-ai">
          <p className="m-0 text-xs leading-4 text-ink-2">
            {say("chat.planCreation.limits.needsAi")}
          </p>
          <Button type="button" size="xs" variant="outline" onClick={chooseAi}>
            {say("setup.coach.ai.choose")}
          </Button>
        </div>
      )}
      {editor?.readFailed === true ? (
        <p role="alert" className="mx-4 mt-2 mb-0 text-xs leading-4 text-danger">
          {say("chat.planCreation.limits.readFailed")}
        </p>
      ) : null}
      {rules.length === 0 ? null : (
        <>
          <div
            role="list"
            aria-label={say("chat.planCreation.limits.list")}
            className="flex flex-wrap gap-2 px-4 pt-3 pb-1"
            data-parity="limits.chips"
          >
            {rules.map((rule, index) => {
              const label = limitText(props.text, rule);
              return (
                <RemovableChip
                  key={`${index}:${JSON.stringify(rule)}`}
                  data-parity="limits.chip"
                  removeLabel={say("chat.planCreation.limits.remove", { limit: label })}
                  disabled={busy}
                  onRemove={() => actions?.removePlanCreationLimit(index)}
                >
                  {label}
                </RemovableChip>
              );
            })}
          </div>
          <p className="mx-4 mt-1 mb-0 text-xs leading-4 text-ink-2">
            {say("chat.planCreation.limits.kept")}
          </p>
        </>
      )}
      {editor === null || editor.unmatched.length === 0 ? null : (
        <p className="mx-4 mt-2 mb-0 text-xs leading-4 text-ink-2" data-parity="limits.not-used">
          {say("chat.planCreation.limits.notUsed", {
            text: props.text.calendar.list(editor.unmatched),
          })}
        </p>
      )}
      <div className="flex flex-wrap gap-2 px-4 pt-3" data-parity="limits.quick-add">
        {QUICK_ADDS.map(([label, seed]) => (
          <button
            key={label}
            type="button"
            disabled={props.disabled || editor === null}
            onClick={() => {
              setDraftText(say(seed));
              queueMicrotask(() => field.current?.focus());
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
              : say("chat.planCreation.limits.added", {
                  count: rules.length,
                  limits: whole(rules.length),
                })
          }
        >
          <Button
            type="button"
            variant={rules.length === 0 ? "outline" : "default"}
            className={rules.length === 0 ? "border-line-2 bg-surface" : undefined}
            disabled={busy}
            onClick={() => actions?.confirmPlanCreationLimits()}
          >
            {rules.length === 0
              ? say("chat.planCreation.limits.skip")
              : say("chat.planCreation.continue")}
          </Button>
        </StepFooter>
      </div>
    </>
  );
}

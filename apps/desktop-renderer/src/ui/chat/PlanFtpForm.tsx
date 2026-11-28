import { PLAN_CREATION_TYPED_FTP_WATTS } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import {
  ChoiceActions,
  ChoiceList,
  ChoiceRow,
  CustomActions,
  ErrorText,
  fieldClass,
  type QuestionFormProps,
} from "./plan-creation-choices";

const SOFT_CHECK_SHARE = 0.15;

function typedWatts(text: string): number | null {
  const value = Number(text);
  return text.trim() !== "" &&
    Number.isInteger(value) &&
    value >= PLAN_CREATION_TYPED_FTP_WATTS.min &&
    value <= PLAN_CREATION_TYPED_FTP_WATTS.max
    ? value
    : null;
}

export function FtpForm(props: QuestionFormProps): ReactElement {
  const { say, format } = usePhrasebook();
  const question = props.question.kind === "ftp-question" ? props.question : null;
  if (question === null) throw new TypeError("FTP question required");
  const current = props.currentAnswer?.kind === "ftp" ? props.currentAnswer.ftp : null;
  const [typing, setTyping] = useState(current?.kind === "typed");
  const [text, setText] = useState(current?.kind === "typed" ? String(current.watts) : "");
  const [error, setError] = useState<string>();
  const editor = useRef<HTMLInputElement>(null);
  const typedTrigger = useRef<HTMLButtonElement>(null);
  const helpId = useId();
  const errorId = useId();
  const checkId = useId();
  const whole = (value: number) => format.number(value, { useGrouping: false });
  const limits = {
    min: whole(PLAN_CREATION_TYPED_FTP_WATTS.min),
    max: whole(PLAN_CREATION_TYPED_FTP_WATTS.max),
  };
  useEffect(() => {
    props.onEditorOpenChange(typing);
    if (typing) queueMicrotask(() => editor.current?.focus());
    return () => props.onEditorOpenChange(false);
  }, [typing, props.onEditorOpenChange]);
  const back = (): void => {
    setError(undefined);
    setTyping(false);
    queueMicrotask(() => typedTrigger.current?.focus());
  };
  const typed = question.typedOption;
  if (typing && typed !== undefined) {
    const watts = typedWatts(text);
    const estimate = typed.estimateWatts;
    const away = watts === null || estimate === null ? 0 : (watts - estimate) / estimate;
    const check =
      watts === null || estimate === null || Math.abs(away) <= SOFT_CHECK_SHARE
        ? null
        : say(
            away > 0 ? "chat.planCreation.ftpAboveEstimate" : "chat.planCreation.ftpBelowEstimate",
            {
              watts: whole(watts),
              percent: whole(Math.round(Math.abs(away) * 100)),
              estimate: whole(estimate),
            },
          );
    return (
      <form
        className="grid gap-inset pt-ctl-px pr-ctl-px-lg pb-ctl-px-lg pl-ctl-px-lg"
        data-parity="custom.editor"
        onSubmit={(event) => {
          event.preventDefault();
          if (watts === null) {
            setError(say("chat.planCreation.ftpInvalid", limits));
            return;
          }
          setError(undefined);
          props.onAnswer({ kind: "ftp", ftp: { kind: "typed", watts } });
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          back();
        }}
        noValidate
      >
        <label className="grid gap-[calc(var(--inset)/2)] text-xs font-semibold leading-4 text-ink-2">
          <span data-parity="custom.label">{say("chat.planCreation.ftpField")}</span>
          <span className="flex items-center gap-inset">
            <input
              ref={editor}
              className={`${fieldClass} w-28`}
              data-parity="ftp.watts"
              type="number"
              inputMode="numeric"
              min={PLAN_CREATION_TYPED_FTP_WATTS.min}
              max={PLAN_CREATION_TYPED_FTP_WATTS.max}
              step={1}
              value={text}
              aria-describedby={[
                helpId,
                error === undefined ? null : errorId,
                check === null ? null : checkId,
              ]
                .filter((id) => id !== null)
                .join(" ")}
              aria-invalid={error !== undefined}
              onChange={(event) => {
                setText(event.currentTarget.value);
                setError(undefined);
              }}
            />
            <span className="text-sm font-semibold text-ink">
              {say("chat.planCreation.ftpUnit")}
            </span>
          </span>
        </label>
        <p id={helpId} className="m-0 text-xs leading-4 text-ink-2">
          {say("chat.planCreation.ftpHelp", limits)}
        </p>
        <ErrorText id={errorId}>{error}</ErrorText>
        {check === null ? null : (
          <p id={checkId} className="m-0 text-xs leading-4 text-warn" role="status">
            {check}
          </p>
        )}
        <CustomActions
          editing={props.editing}
          onCancel={props.onCancel}
          busy={props.busy}
          continueDisabled={false}
          onBack={back}
        />
      </form>
    );
  }
  return (
    <div>
      <ChoiceList>
        {[
          ...question.options.map((option, index) => (
            <ChoiceRow
              key={option.choice}
              answerId={option.choice}
              number={index + 1}
              label={option.label}
              detail={option.detail}
              selected={current?.kind === option.choice}
              disabled={props.busy}
              onClick={() =>
                props.onAnswer({
                  kind: "ftp",
                  ftp:
                    option.choice === "eftp"
                      ? { kind: "eftp", watts: option.watts }
                      : { kind: option.choice },
                })
              }
            />
          )),
          ...(typed === undefined
            ? []
            : [
                <ChoiceRow
                  key="typed"
                  buttonRef={typedTrigger}
                  answerId="typed"
                  label={typed.label}
                  detail={typed.detail}
                  custom
                  disabled={props.busy}
                  onClick={() => setTyping(true)}
                />,
              ]),
        ]}
      </ChoiceList>
      <p className="m-0 px-4 pb-4 text-xs leading-4 text-ink-2" data-parity="question.note">
        {question.note}
      </p>
      <ChoiceActions {...props} />
    </div>
  );
}

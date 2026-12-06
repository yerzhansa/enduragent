import type { PlanChangeModel, PlanChangeReceipt } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { calendarPlanChange, dateKeyOf } from "../../calendar/life-happened";
import { useCalendarText } from "../calendar/calendar-text";
import { ReceiptRow } from "../kit-next/timeline";
import { conversationUlidTime, type ConversationProjectionRow } from "./conversation-timeline";

type ReceiptLine =
  | PlanChangeReceipt
  | { readonly kind: "keep-easy-ended"; readonly hardFrom: string };

type Say = ReturnType<typeof usePhrasebook>["say"];

function receiptWords(line: ReceiptLine, say: Say, day: (civil: string) => string): string {
  switch (line.kind) {
    case "life-happened":
      return line.result.kind === "ride"
        ? say("chat.planChange.receipt.ride", {
            date: day(line.date),
            minutes: line.result.minutes,
          })
        : say(
            line.result.kind === "rest"
              ? "chat.planChange.receipt.rest"
              : "chat.planChange.receipt.pool",
            { date: day(line.date) },
          );
    case "life-happened-undone":
      return say("chat.planChange.receipt.undone", { date: day(line.date) });
    case "keep-easy":
      return say("chat.planChange.receipt.keepEasy", { date: day(line.end) });
    case "feel-better":
      return say("chat.planChange.receipt.feelBetter", { date: day(line.hardFrom) });
    case "keep-easy-ended":
      return say("chat.planChange.receipt.keepEasyEnded", { date: day(line.hardFrom) });
  }
}

function ReceiptText(props: { readonly line: ReceiptLine }): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  return (
    <ReceiptRow data-parity="plan-change-receipt">
      {receiptWords(props.line, say, (civil) => text.weekdayDayMonth(dateKeyOf(civil)))}
    </ReceiptRow>
  );
}

export function calendarChangeRows(
  change: PlanChangeModel,
): readonly ConversationProjectionRow<ReactElement>[] | null {
  if (!calendarPlanChange(change)) return null;
  const receipt = change.receipt;
  if (change.status !== "applied" || receipt === undefined) return [];
  const rows: ConversationProjectionRow<ReactElement>[] = [
    {
      projection: { kind: "plan-change-receipt", id: change.changeId },
      value: <ReceiptText line={receipt} />,
      occurredAtMs: conversationUlidTime(change.changeId),
    },
  ];
  if (receipt.kind === "keep-easy" && receipt.ended !== null) {
    rows.push({
      projection: { kind: "plan-change-receipt", id: `${change.changeId}:ended` },
      value: <ReceiptText line={{ kind: "keep-easy-ended", hardFrom: receipt.ended.hardFrom }} />,
      occurredAtMs: receipt.ended.atMs,
    });
  }
  return rows;
}

import { stepCountIs } from "ai";
import type { ModelMessage, Tool, ToolSet } from "ai";
import type { LanguageResolution } from "@enduragent/i18n";
import type {
  AnswerCoachDecisionRpcParams,
  AnswerCoachDecisionRpcResult,
  CoachDecisionContinuationLineage,
  CoachDecisionReadModel,
  GetCoachDecisionRpcParams,
  GetCoachDecisionRpcResult,
  PlanIntakePatch,
  ResumeCoachDecisionRpcParams,
  ResumeCoachDecisionRpcResult,
  SkipCoachDecisionRpcParams,
  SkipCoachDecisionRpcResult,
  TurnEvent,
  TurnEventHandler,
} from "@enduragent/coach-contract";
import { PlanIntakePatchSchema, RequestUserDecisionResultSchema } from "@enduragent/coach-contract";
import type { EngineHostPorts, TranscriptCompletedTurnInput } from "../host-ports.js";
import type { LLM } from "../llm.js";
import type { Sport } from "../sport.js";
import { messageText } from "../sport/model-message.js";
import type { TurnFailure } from "./coach-agent-copy.js";
import {
  COACH_DECISION_TOOL_NAME,
  decisionConsequence,
  decisionContinuationMessage,
  decisionRequestInput,
} from "./coach-decision-tool.js";
import { toolsForChat, type CoachToolModes } from "./coach-tool-sets.js";
import { withConversationTurn } from "./continuous-conversation.js";
import { readConversationRequest, type ConversationContextPort } from "./conversation-context.js";
import { assertPlanCoachReplyAuthority } from "./plan-coach-authority.js";
import {
  computeAssembledHash,
  computeTemplateHash,
  promptLineageSchemaVersion,
  sha256_16,
} from "./prompt-lineage.js";
import { withSessionLock } from "./session-lock.js";
import { staticRuleBlocks, type WorkoutRuleOptions } from "./system-prompt.js";
import { withToolResultsAdjacent } from "./tool-result-order.js";
import { createTurnContext } from "./turn-context.js";
import { traceTurn } from "./turn-trace.js";

export interface ActiveChatTurn {
  readonly turnId: string;
  readonly controller: AbortController;
}

export interface DecisionAgent {
  readonly sport: Sport;
  readonly ports: EngineHostPorts;
  readonly llm: LLM;
  readonly toolSets: CoachToolModes;
  readonly decisionTool: Tool | undefined;
  readonly activeChatTurns: Map<string, ActiveChatTurn>;
  continuousConversation(chatId: string): ConversationContextPort | undefined;
  templateHashForChat(chatId: string, tools: ToolSet, rules: WorkoutRuleOptions): string;
  buildChatSystemPrompt(
    chatId: string,
    language: LanguageResolution | undefined,
    rules: WorkoutRuleOptions,
  ): Promise<{ readonly systemPrompt: string }>;
  historyTokenBudget(systemPrompt: string): number;
  classifyTurnFailure(error: unknown): TurnFailure;
  recordTurn(operation: "turn-interrupted", input: TranscriptCompletedTurnInput): Promise<void>;
}

export class CoachDecisions {
  constructor(private readonly agent: DecisionAgent) {}

  async settleBefore(chatId: string): Promise<void> {
    const decision = await this.agent.ports.coachDecisions?.getDecision(chatId);
    if (decision === undefined || decision === null) return;
    if (decision.status === "unanswered") {
      throw new Error("Answer or skip the active Coach decision before sending another message.");
    }
    if (decision.status === "answered" && decision.continuation.status === "pending") {
      throw new Error("Resume the active Coach decision before sending another message.");
    }
    await this.repairCoachDecisionSession(decision);
  }

  async getCoachDecision(request: GetCoachDecisionRpcParams): Promise<GetCoachDecisionRpcResult> {
    const store = this.requireCoachDecisionStore();
    return { decision: await store.getDecision(request.chatId, request.decisionId) };
  }

  async answerCoachDecision(
    request: AnswerCoachDecisionRpcParams,
    onEvent?: TurnEventHandler,
  ): Promise<AnswerCoachDecisionRpcResult> {
    const conversation = this.agent.continuousConversation(request.chatId);
    return withConversationTurn(conversation, request.chatId, async () => {
      const store = this.requireCoachDecisionStore();
      const current = await store.getDecision(request.chatId, request.decisionId);
      if (current === null) throw new Error("Decision was not found.");
      let answered: CoachDecisionReadModel;
      if (current.status === "answered") {
        if (JSON.stringify(current.answer) !== JSON.stringify(request.answer)) {
          throw new Error("Decision is immutable after it is answered.");
        }
        answered = current;
      } else {
        if (current.status !== "unanswered") throw new Error("Decision is already terminal.");
        const consequence = decisionConsequence(current, request.answer);
        answered = await store.answerDecision({
          chatId: request.chatId,
          decisionId: request.decisionId,
          answer: request.answer,
          consequence,
          continuationId: this.agent.ports.randomId(),
          answeredAt: new Date(this.agent.ports.now()).toISOString(),
        });
      }
      const decision = await this.continueCoachDecision(answered, onEvent);
      return { decision };
    });
  }

  async skipCoachDecision(
    request: SkipCoachDecisionRpcParams,
  ): Promise<SkipCoachDecisionRpcResult> {
    return withSessionLock(request.chatId, async () => {
      const store = this.requireCoachDecisionStore();
      const current = await store.getDecision(request.chatId, request.decisionId);
      if (current === null) throw new Error("Decision was not found.");
      const decision = await store.skipDecision({
        chatId: request.chatId,
        decisionId: request.decisionId,
        skippedAt: new Date(this.agent.ports.now()).toISOString(),
      });
      const athleteText = await store.getDecisionAthleteText(request.chatId, request.decisionId);
      if (athleteText === null) throw new Error("Decision athlete context was not found.");
      try {
        await this.agent.ports.chatStore.persistDecisionContext({
          chatId: request.chatId,
          decisionId: request.decisionId,
          athleteText,
          request: decisionRequestInput(current),
          result: RequestUserDecisionResultSchema.parse({
            status: "skipped",
            decisionId: request.decisionId,
          }),
        });
      } catch (error) {
        this.agent.ports.logger.warn("decision_session_skip_write_failed", error);
      }
      return { decision };
    });
  }

  async resumeCoachDecision(
    request: ResumeCoachDecisionRpcParams,
    onEvent?: TurnEventHandler,
  ): Promise<ResumeCoachDecisionRpcResult> {
    const conversation = this.agent.continuousConversation(request.chatId);
    return withConversationTurn(conversation, request.chatId, async () => {
      const current = await this.requireCoachDecisionStore().getDecision(
        request.chatId,
        request.decisionId,
      );
      if (current === null) throw new Error("Decision was not found.");
      if (current.status !== "answered") throw new Error("Decision has no continuation.");
      const alreadyCompleted = current.continuation.status === "completed";
      const decision = await this.continueCoachDecision(current, onEvent);
      return { decision, resumed: !alreadyCompleted };
    });
  }

  private notifyDecisionEvent(onEvent: TurnEventHandler | undefined, event: TurnEvent): void {
    try {
      onEvent?.(event);
    } catch (error) {
      this.agent.ports.logger.warn("decision_event_consumer_failed", error);
    }
  }

  private requireCoachDecisionStore() {
    if (this.agent.ports.coachDecisions === undefined) {
      throw new Error("Coach decisions are unavailable for this engine.");
    }
    return this.agent.ports.coachDecisions;
  }

  private async repairCoachDecisionSession(decision: CoachDecisionReadModel): Promise<void> {
    if (decision.status !== "skipped" && decision.status !== "answered") return;
    if (decision.status === "answered" && decision.continuation.status !== "completed") return;
    const store = this.requireCoachDecisionStore();
    const athleteText = await store.getDecisionAthleteText(decision.chatId, decision.decisionId);
    if (athleteText === null) throw new Error("Decision athlete context was not found.");
    const result =
      decision.status === "skipped"
        ? RequestUserDecisionResultSchema.parse({
            status: "skipped",
            decisionId: decision.decisionId,
          })
        : RequestUserDecisionResultSchema.parse({
            status: "answered",
            decisionId: decision.decisionId,
            answer: decision.answer,
            consequence: decision.consequence,
          });
    const completed =
      decision.status === "answered" && decision.continuation.status === "completed"
        ? decision.continuation
        : undefined;
    await this.agent.ports.chatStore.persistDecisionContext({
      chatId: decision.chatId,
      decisionId: decision.decisionId,
      athleteText,
      request: decisionRequestInput(decision),
      result,
      ...(completed === undefined || completed.lineage === undefined
        ? {}
        : {
            coachText: completed.coachText,
            continuationId: completed.continuationId,
            lineage: completed.lineage,
          }),
    });
  }

  private async continueCoachDecision(
    decision: CoachDecisionReadModel,
    onEvent?: TurnEventHandler,
  ): Promise<CoachDecisionReadModel> {
    if (decision.status !== "answered") throw new Error("Decision has no continuation.");
    if (decision.continuation.status === "completed") {
      if (!("turnId" in decision.continuation) || !("coachText" in decision.continuation)) {
        throw new Error("Completed decision continuation is incomplete.");
      }
      this.notifyDecisionEvent(onEvent, {
        type: "turn-start",
        turnId: decision.continuation.turnId,
        chatId: decision.chatId,
      });
      await this.repairCoachDecisionSession(decision);
      this.notifyDecisionEvent(onEvent, {
        type: "final-text",
        turnId: decision.continuation.turnId,
        text: decision.continuation.coachText,
      });
      return decision;
    }
    const store = this.requireCoachDecisionStore();
    const active = await store.getDecision(decision.chatId);
    if (active?.status === "unanswered" && active.decisionId !== decision.decisionId) {
      throw new Error("Another Coach decision is active.");
    }
    const turnId = this.agent.ports.randomId();
    this.notifyDecisionEvent(onEvent, { type: "turn-start", turnId, chatId: decision.chatId });
    const athleteText = await store.getDecisionAthleteText(decision.chatId, decision.decisionId);
    if (athleteText === null) throw new Error("Decision athlete context was not found.");
    const latestAthleteText =
      decision.answer.kind === "custom" ? decision.answer.text : athleteText;
    const context = createTurnContext({
      language: await this.agent.ports.language.resolveFor({
        chatId: decision.chatId,
        athleteText: latestAthleteText,
      }),
      resolvedCs: null,
      chatId: decision.chatId,
      athleteText: "",
      turnId,
    });
    const isPlan = decision.chatId.startsWith("plan:");
    const chatTools = toolsForChat(this.agent.toolSets, decision.chatId);
    const continuationTools = isPlan ? chatTools.tools : undefined;
    const lineageTemplateHash = isPlan
      ? this.agent.templateHashForChat(decision.chatId, chatTools.tools, chatTools.rules)
      : computeTemplateHash({
          soul: this.agent.sport.soul,
          skills: this.agent.sport.skills,
          ruleBlocks: staticRuleBlocks(this.agent.sport.sessionClusterGapMinutes, chatTools.rules),
          toolSchemas:
            this.agent.decisionTool === undefined
              ? undefined
              : { [COACH_DECISION_TOOL_NAME]: this.agent.decisionTool },
          model: this.agent.ports.config.models.chat.model,
        });
    const system =
      (await this.agent.buildChatSystemPrompt(decision.chatId, context.language, chatTools.rules))
        .systemPrompt + `\n\n# Decision Continuation\n\n${decisionContinuationMessage(decision)}`;
    const conversation = this.agent.continuousConversation(decision.chatId);
    const history =
      conversation === undefined
        ? (await this.agent.ports.chatStore.load(decision.chatId)).messages
        : (await readConversationRequest(conversation, this.agent.historyTokenBudget(system))).kept;
    const historyWithAthlete =
      athleteText === "" ||
      history.some((message) => message.role === "user" && messageText(message) === athleteText)
        ? history
        : [...history, { role: "user", content: athleteText } as ModelMessage];
    const toolCallId = `decision-${decision.decisionId}`;
    const toolResult = RequestUserDecisionResultSchema.parse({
      status: "answered",
      decisionId: decision.decisionId,
      answer: decision.answer,
      consequence: decision.consequence,
    });
    const hasDecisionCall = historyWithAthlete.some(
      (message) =>
        message.role === "assistant" &&
        Array.isArray(message.content) &&
        message.content.some(
          (part) =>
            part.type === "tool-call" &&
            part.toolCallId === toolCallId &&
            part.toolName === COACH_DECISION_TOOL_NAME,
        ),
    );
    const messages = withToolResultsAdjacent([
      ...historyWithAthlete,
      ...(hasDecisionCall
        ? []
        : [
            {
              role: "assistant",
              content: [
                {
                  type: "tool-call",
                  toolCallId,
                  toolName: COACH_DECISION_TOOL_NAME,
                  input: decisionRequestInput(decision),
                },
              ],
            },
          ]),
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId,
            toolName: COACH_DECISION_TOOL_NAME,
            output: { type: "json", value: toolResult },
          },
        ],
      },
    ] as ModelMessage[]);
    const abortController = new AbortController();
    let streamedText = "";
    const activeTurn = { turnId, controller: abortController };
    this.agent.activeChatTurns.set(decision.chatId, activeTurn);
    try {
      return await traceTurn(
        turnId,
        async () => {
          const result = await this.agent.llm.generate({
            system,
            messages,
            tools: continuationTools,
            stopWhen: stepCountIs(10),
            maxSteps: 10,
            caller: "chat",
            turnId,
            context,
            cacheKey: sha256_16(decision.chatId),
            signal: abortController.signal,
            onTextDelta: (delta) => {
              streamedText += delta;
              if (!isPlan) {
                this.notifyDecisionEvent(onEvent, { type: "text_delta", turnId, delta });
              }
            },
          });
          const coachText = result.text.trim();
          if (coachText === "") throw new Error("Decision continuation returned no Coach text.");
          if (isPlan) assertPlanCoachReplyAuthority(coachText);
          const requestedPatch =
            (await this.requireCoachDecisionStore().getDecisionPlanIntakePatch?.(
              decision.chatId,
              decision.decisionId,
            )) ?? null;
          const combinedPatch =
            requestedPatch === null && context.planIntake.patch === null
              ? null
              : PlanIntakePatchSchema.parse({
                  ...requestedPatch,
                  ...context.planIntake.patch,
                });
          return this.completeCoachDecisionContinuation(
            decision,
            coachText,
            turnId,
            {
              system,
              messages,
              templateHash: lineageTemplateHash,
              planIntakePatch: combinedPatch,
            },
            onEvent,
          );
        },
        (error) => this.agent.classifyTurnFailure(error),
      );
    } catch (error) {
      if (!abortController.signal.aborted) throw error;
      await this.agent.recordTurn("turn-interrupted", {
        chatId: decision.chatId,
        turnId,
        completedAt: new Date(this.agent.ports.now()).toISOString(),
        athleteText: "",
        coachText: streamedText,
      });
      this.notifyDecisionEvent(onEvent, {
        type: "interrupted",
        turnId,
        chatId: decision.chatId,
        text: streamedText,
      });
      const interruptedDecision = await this.requireCoachDecisionStore().getDecision(
        decision.chatId,
        decision.decisionId,
      );
      if (interruptedDecision === null)
        throw new Error("Interrupted Coach decision was not found.");
      return interruptedDecision;
    } finally {
      if (this.agent.activeChatTurns.get(decision.chatId) === activeTurn) {
        this.agent.activeChatTurns.delete(decision.chatId);
      }
    }
  }

  private async completeCoachDecisionContinuation(
    decision: Extract<CoachDecisionReadModel, { status: "answered" }>,
    coachText: string,
    turnId: string,
    lineageInput: {
      readonly system: string;
      readonly messages: ModelMessage[];
      readonly templateHash: string;
      readonly planIntakePatch: PlanIntakePatch | null;
    },
    onEvent?: TurnEventHandler,
  ): Promise<CoachDecisionReadModel> {
    const store = this.requireCoachDecisionStore();
    const lineage: CoachDecisionContinuationLineage = {
      templateHash: lineageInput.templateHash,
      assembledHash: computeAssembledHash(lineageInput.system, lineageInput.messages),
      provider: this.agent.ports.config.models.chat.provider,
      model: this.agent.ports.config.models.chat.model,
      lineageVersion: promptLineageSchemaVersion(lineageInput.messages),
      ...(lineageInput.planIntakePatch === null
        ? {}
        : { planIntakePatch: lineageInput.planIntakePatch }),
    };
    const completed = await store.completeDecisionContinuation({
      chatId: decision.chatId,
      decisionId: decision.decisionId,
      continuationId: decision.continuation.continuationId,
      turnId,
      coachText,
      lineage,
      completedAt: new Date(this.agent.ports.now()).toISOString(),
    });
    const athleteText = await store.getDecisionAthleteText(decision.chatId, decision.decisionId);
    if (athleteText === null) throw new Error("Decision athlete context was not found.");
    try {
      await this.agent.ports.chatStore.persistDecisionContext({
        chatId: decision.chatId,
        decisionId: decision.decisionId,
        athleteText,
        request: decisionRequestInput(decision),
        result: RequestUserDecisionResultSchema.parse({
          status: "answered",
          decisionId: decision.decisionId,
          answer: decision.answer,
          consequence: decision.consequence,
        }),
        coachText,
        continuationId: decision.continuation.continuationId,
        lineage,
      });
    } catch (error) {
      this.agent.ports.logger.warn("decision_session_continuation_write_failed", error);
    }
    this.notifyDecisionEvent(onEvent, { type: "final-text", turnId, text: coachText });
    return completed;
  }
}

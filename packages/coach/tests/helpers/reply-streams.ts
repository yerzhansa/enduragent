type WireFormat = "messages" | "generate-content" | "responses" | "chat-completions";

export const ROUTES = {
  anthropic: { model: "claude-sonnet-5-6", format: "messages" },
  google: { model: "gemini-4-neon", format: "generate-content" },
  openai: { model: "gpt-6.2-sol", format: "responses" },
  "openai-codex": { model: "gpt-6-luna", format: "responses" },
  deepseek: { model: "deepseek-flash", format: "chat-completions" },
  qwen: { model: "qwen4-max", format: "chat-completions" },
  minimax: { model: "MiniMax-M4", format: "chat-completions" },
  kimi: { model: "kimi-k3.1-pro", format: "chat-completions" },
  zai: { model: "glm-5.4", format: "chat-completions" },
  openrouter: { model: "qwen/qwen4-max", format: "chat-completions" },
  "enduragent-free": {
    model: "deepseek/deepseek-v4.1-flash-1017",
    format: "chat-completions",
  },
} as const satisfies Record<string, { readonly model: string; readonly format: WireFormat }>;

export type Route = keyof typeof ROUTES;
export const ALL_ROUTES = Object.keys(ROUTES) as Route[];
export const CHAT_COMPLETION_ROUTES = ALL_ROUTES.filter(
  (route) => ROUTES[route].format === "chat-completions",
);

export type Ending =
  | "finished"
  | "reply-limit"
  | "withheld"
  | "closed-early"
  | "connection-dropped"
  | "error-in-stream"
  | "end-mark-without-a-reason"
  | "reason-without-an-end-mark"
  | "unknown-reason";

export interface StreamedReply {
  readonly text?: string;
  readonly tool?: {
    readonly id?: string;
    readonly name: string;
    readonly input: unknown;
    readonly stopsMidArguments?: true;
  };
  readonly ending: Ending;
  readonly reasonWord?: string;
}

const argumentsOf = ({ input, stopsMidArguments }: NonNullable<StreamedReply["tool"]>): string => {
  const whole = JSON.stringify(input);
  return stopsMidArguments === true ? whole.slice(0, Math.ceil(whole.length / 2)) : whole;
};

const callIdOf = ({ tool }: StreamedReply): string => tool?.id ?? `call_${answers}`;

const REASONS: Record<WireFormat, Partial<Record<Ending, string>>> = {
  messages: { finished: "end_turn", "reply-limit": "max_tokens", withheld: "refusal" },
  "generate-content": { finished: "STOP", "reply-limit": "MAX_TOKENS", withheld: "SAFETY" },
  responses: { "reply-limit": "max_output_tokens", withheld: "content_filter" },
  "chat-completions": {
    finished: "stop",
    "reason-without-an-end-mark": "stop",
    "reply-limit": "length",
    withheld: "content_filter",
    "unknown-reason": "eos",
  },
};

const ERRORS: Record<WireFormat, object> = {
  messages: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
  "generate-content": { error: { code: 503, message: "Overloaded", status: "UNAVAILABLE" } },
  responses: {
    type: "response.failed",
    response: { id: "resp", error: { code: "server_error", message: "Overloaded" } },
  },
  "chat-completions": { error: { code: 503, message: "Overloaded" } },
};

const ENDS_WITHOUT_A_MARK: ReadonlySet<Ending> = new Set([
  "closed-early",
  "connection-dropped",
  "reason-without-an-end-mark",
]);

let answers = 0;

function chatCompletions(model: string, reply: StreamedReply, reason?: string): object[] {
  const { text, tool } = reply;
  const chunk = (delta: object, finish_reason: string | null = null, rest: object = {}) => ({
    id: `answer-${answers}`,
    object: "chat.completion.chunk",
    created: 1,
    model,
    choices: [{ index: 0, delta, finish_reason }],
    ...rest,
  });
  const name = tool?.name;
  const call = { index: 0, id: callIdOf(reply), type: "function" };
  const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
  return [
    ...(text === undefined ? [] : [chunk({ role: "assistant", content: text })]),
    ...(tool === undefined
      ? []
      : [
          chunk({
            role: "assistant",
            content: null,
            tool_calls: [{ ...call, function: { name, arguments: argumentsOf(tool) } }],
          }),
        ]),
    ...(reason === undefined ? [] : [chunk({}, tool ? "tool_calls" : reason, { usage })]),
  ];
}

function messages(model: string, reply: StreamedReply, reason?: string): object[] {
  const { text, tool } = reply;
  const index = text === undefined ? 0 : 1;
  const start = {
    id: `answer-${answers}`,
    type: "message",
    role: "assistant",
    model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 1 },
  };
  const block = (at: number, content_block: object, delta: object, ended: boolean) => [
    { type: "content_block_start", index: at, content_block },
    { type: "content_block_delta", index: at, delta },
    ...(ended ? [{ type: "content_block_stop", index: at }] : []),
  ];
  return [
    { type: "message_start", message: start },
    ...(text === undefined
      ? []
      : block(0, { type: "text", text: "" }, { type: "text_delta", text }, reason !== undefined)),
    ...(tool === undefined
      ? []
      : block(
          index,
          { type: "tool_use", id: callIdOf(reply), name: tool.name, input: {} },
          { type: "input_json_delta", partial_json: argumentsOf(tool) },
          tool.stopsMidArguments !== true,
        )),
    ...(reason === undefined
      ? []
      : [
          {
            type: "message_delta",
            delta: { stop_reason: tool ? "tool_use" : reason, stop_sequence: null },
            usage: { output_tokens: 20 },
          },
          { type: "message_stop" },
        ]),
  ];
}

function generateContent({ text, tool }: StreamedReply, reason?: string): object[] {
  const parts = [
    ...(text === undefined ? [] : [{ text }]),
    ...(tool === undefined
      ? []
      : [
          {
            functionCall: { name: tool.name, args: tool.input },
            thoughtSignature: "c3ludGhldGlj",
          },
        ]),
  ];
  const finish = reason === undefined ? {} : { finishReason: reason };
  return [
    {
      candidates: [{ content: { role: "model", parts }, index: 0, ...finish }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 },
    },
  ];
}

function responses(model: string, reply: StreamedReply): object[] {
  const { text, tool, ending } = reply;
  const id = `resp_${answers}`;
  const ends = ending === "finished" || ending === "reply-limit" || ending === "withheld";
  const reason = REASONS.responses[ending];
  const call = {
    type: "function_call",
    id: `fc_${answers}`,
    call_id: callIdOf(reply),
    name: tool?.name,
  };
  const input = tool === undefined ? "" : argumentsOf(tool);
  const message = { type: "message", id: `msg_${answers}`, role: "assistant" };
  const content = [{ type: "output_text", text, annotations: [] }];
  const at = { item_id: message.id, output_index: 0, content_index: 0 };
  return [
    { type: "response.created", response: { id, created_at: 1, model, service_tier: null } },
    ...(tool === undefined
      ? []
      : [
          {
            type: "response.output_item.added",
            output_index: 0,
            item: { ...call, arguments: "" },
          },
          {
            type: "response.function_call_arguments.delta",
            item_id: call.id,
            output_index: 0,
            delta: input,
          },
          ...(tool.stopsMidArguments === true
            ? []
            : [
                {
                  type: "response.function_call_arguments.done",
                  item_id: call.id,
                  output_index: 0,
                  arguments: input,
                },
                {
                  type: "response.output_item.done",
                  output_index: 0,
                  item: { ...call, arguments: input, status: "completed" },
                },
              ]),
        ]),
    ...(text === undefined
      ? []
      : [
          {
            type: "response.output_item.added",
            output_index: 0,
            item: { ...message, content: [] },
          },
          {
            type: "response.content_part.added",
            ...at,
            part: { type: "output_text", text: "", annotations: [] },
          },
          { type: "response.output_text.delta", ...at, delta: text },
          ...(ends
            ? [
                {
                  type: "response.output_item.done",
                  output_index: 0,
                  item: { ...message, content },
                },
              ]
            : []),
        ]),
    ...(ends
      ? [
          {
            type: reason === undefined ? "response.completed" : "response.incomplete",
            response: {
              id,
              status: reason === undefined ? "completed" : "incomplete",
              incomplete_details: reason === undefined ? null : { reason },
              usage: {
                input_tokens: 100,
                input_tokens_details: { cached_tokens: 0 },
                output_tokens: 20,
                output_tokens_details: { reasoning_tokens: 0 },
                total_tokens: 120,
              },
              service_tier: null,
            },
          },
        ]
      : []),
  ];
}

function eventsOf(route: Route, reply: StreamedReply): object[] {
  const { model, format } = ROUTES[route];
  const reason = reply.reasonWord ?? REASONS[format][reply.ending];
  if (format === "messages") return messages(model, reply, reason);
  if (format === "generate-content") return generateContent(reply, reason);
  if (format === "responses") return responses(model, reply);
  return chatCompletions(model, reply, reason);
}

export interface HangsAtTheEnd {
  readonly signal: AbortSignal;
  readonly reached: () => void;
}

export function streamedReply(route: Route, reply: StreamedReply, hangs?: HangsAtTheEnd): Response {
  answers += 1;
  const { format } = ROUTES[route];
  const { ending } = reply;
  const events = eventsOf(route, reply);
  if (ending === "error-in-stream") events.push(ERRORS[format]);
  const named = format === "messages" || format === "responses";
  const lines = events.map((event) => {
    const name = named ? `event: ${(event as { readonly type: string }).type}\n` : "";
    return `${name}data: ${JSON.stringify(event)}\n\n`;
  });
  const marksTheEnd = !ENDS_WITHOUT_A_MARK.has(ending);
  if (format === "chat-completions" && marksTheEnd) lines.push("data: [DONE]\n\n");
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const line = lines.shift();
      if (line !== undefined) return controller.enqueue(encoder.encode(line));
      await new Promise((resolve) => setImmediate(resolve));
      if (hangs !== undefined) {
        const { signal, reached } = hangs;
        reached();
        await new Promise((stop) => signal.addEventListener("abort", stop, { once: true }));
        return controller.error(signal.reason);
      }
      if (ending !== "connection-dropped") return controller.close();
      controller.error(new TypeError("terminated", { cause: { code: "UND_ERR_SOCKET" } }));
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

export const errorPage = (): Response =>
  new Response("<html><body>502 Bad Gateway</body></html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  });

export const refusal = (status: number, message: string): Response =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { "content-type": "application/json" },
  });

function plainAnswer(route: Route, text: string): object {
  const { model, format } = ROUTES[route];
  if (format === "chat-completions")
    return {
      id: "check",
      object: "chat.completion",
      created: 1,
      model,
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    };
  if (format === "messages")
    return {
      id: "check",
      type: "message",
      role: "assistant",
      model,
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 2 },
    };
  if (format === "generate-content")
    return {
      candidates: [
        { content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 },
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
    };
  return {
    id: "check",
    created_at: 1,
    model,
    output: [
      {
        type: "message",
        role: "assistant",
        id: "msg",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
    usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
    status: "completed",
  };
}

export const checkAnswer = (route: Route, text = "OK"): Response =>
  new Response(JSON.stringify(plainAnswer(route, text)), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

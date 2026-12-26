import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { classifyQuestion, sanitizeAssistantText } from "./agentGuardrails.js";
import { agentTools, executeAgentTool } from "./agentTools.js";

const MAX_TOOL_ROUNDS = 6;

// Shared state passed between every node in the LangGraph workflow.
const AgentState = Annotation.Root({
  question: Annotation(),
  graphScope: Annotation(),
  scopeType: Annotation(),
  hasHistory: Annotation(),
  messages: Annotation({
    reducer: (prev, next) => prev.concat(next),
    default: () => [],
  }),
  toolSummaries: Annotation({
    reducer: (prev, next) => prev.concat(next),
    default: () => [],
  }),
  round: Annotation({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  guardrailBlocked: Annotation({
    reducer: (_prev, next) => next,
    default: () => false,
  }),
  finalText: Annotation({
    reducer: (_prev, next) => next,
    default: () => "",
  }),
  alreadyStreamed: Annotation({
    reducer: (_prev, next) => next,
    default: () => false,
  }),
});

function parseToolArgs(rawArgs) {
  if (!rawArgs) return {};
  if (typeof rawArgs === "object") return rawArgs;
  try {
    const parsed = JSON.parse(rawArgs);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Builds and compiles the LangGraph workflow:
 *
 * START -> guardrail -> (blocked) -> sanitize -> END
 *                    -> agent -> (tool_calls & rounds left) -> tools -> agent
 *                             -> (tool_calls & max rounds)  -> finalize -> sanitize -> END
 *                             -> (no tool_calls)            -> sanitize -> END
 */
export function buildAgentGraph({ client, model, emit, isAborted }) {
  const activeScopeLabel = (scopeType) =>
    scopeType === "selection" ? "lasso-selected subgraph" : "entire graph";

  // Node 1: Check whether the question is about the graph or out of scope.
  async function guardrailNode(state) {
    const check = classifyQuestion(
      state.question,
      state.graphScope,
      state.hasHistory,
    );

    if (!check.allowed) {
      return {
        guardrailBlocked: true,
        finalText: check.message,
      };
    }

    emit("status", {
      message: `Analyzing ${activeScopeLabel(state.scopeType)}...`,
    });

    return { guardrailBlocked: false };
  }

  // Node 2: Ask the LLM what to do next (call tools or answer).
  async function agentNode(state) {
    if (isAborted()) return {};

    const completion = await client.chat.completions.create({
      model,
      messages: state.messages,
      tools: agentTools,
      tool_choice: "auto",
    });

    const assistantMessage = completion.choices[0]?.message;
    if (!assistantMessage) {
      throw new Error("Model returned no response");
    }

    const toolCalls = assistantMessage.tool_calls ?? [];

    return {
      messages: [assistantMessage],
      round: state.round + 1,
      finalText: toolCalls.length === 0 ? assistantMessage.content || "" : "",
    };
  }

  // Node 3: Execute every tool requested by the LLM and stream visualizations.
  async function toolsNode(state) {
    const lastMessage = state.messages[state.messages.length - 1];
    const toolCalls = lastMessage?.tool_calls ?? [];
    const toolMessages = [];
    const summaries = [];

    for (const call of toolCalls) {
      if (isAborted()) break;

      const toolName = call.function?.name;
      const toolArgs = parseToolArgs(call.function?.arguments);

      emit("status", { message: `Running ${toolName}...` });

      const { output, visualization, summary } = await executeAgentTool(
        toolName,
        toolArgs,
        state.graphScope,
      );

      emit("tool", {
        name: toolName,
        args: toolArgs,
        summary,
        hasError: Boolean(output?.error),
      });
      summaries.push(summary);

      if (visualization) {
        emit("visualization", visualization);
      }

      toolMessages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(output),
      });
    }

    return {
      messages: toolMessages,
      toolSummaries: summaries,
    };
  }

  // Node 4: If max tool rounds are reached, ask the LLM for a final answer.
  async function finalizeNode(state) {
    if (isAborted()) return {};

    emit("status", { message: "Writing answer..." });

    const stream = await client.chat.completions.create({
      model,
      messages: [
        ...state.messages,
        {
          role: "user",
          content:
            "Provide a clear, concise final answer in plain English (no raw JSON or code blocks) grounded strictly in the tool results above.",
        },
      ],
      stream: true,
      tool_choice: "none",
    });

    let buffered = "";
    let bufferingJson = null;
    let streamedAny = false;

    for await (const chunk of stream) {
      if (isAborted()) return {};
      const text = chunk.choices[0]?.delta?.content;
      if (!text) continue;

      if (bufferingJson === null) {
        buffered += text;
        const firstChar = buffered.trimStart()[0];
        if (!firstChar) continue;

        if (firstChar === "{" || firstChar === "[" || firstChar === "`") {
          bufferingJson = true;
        } else {
          bufferingJson = false;
          emit("token", { text: buffered });
          streamedAny = true;
          buffered = "";
        }
      } else if (bufferingJson) {
        buffered += text;
      } else {
        emit("token", { text });
        streamedAny = true;
      }
    }

    return {
      finalText: buffered,
      alreadyStreamed: streamedAny,
    };
  }

  // Node 5: Clean up any raw JSON output and finish the SSE stream.
  async function sanitizeNode(state) {
    if (isAborted()) return {};

    const shouldEmit = !state.alreadyStreamed || state.finalText.trim().length > 0;
    if (shouldEmit) {
      const safeText = state.guardrailBlocked
        ? state.finalText
        : sanitizeAssistantText(state.finalText, state.toolSummaries);

      if (safeText) {
        emit("token", { text: safeText });
      }
    }

    emit("done", {});
    return {};
  }

  // Routing functions (conditional edges).
  function routeAfterGuardrail(state) {
    return state.guardrailBlocked ? "sanitize" : "agent";
  }

  function routeAfterAgent(state) {
    const lastMessage = state.messages[state.messages.length - 1];
    const hasToolCalls = (lastMessage?.tool_calls?.length ?? 0) > 0;

    if (!hasToolCalls) return "sanitize";
    if (state.round >= MAX_TOOL_ROUNDS) return "finalize";
    return "tools";
  }

  const workflow = new StateGraph(AgentState)
    .addNode("guardrail", guardrailNode)
    .addNode("agent", agentNode)
    .addNode("tools", toolsNode)
    .addNode("finalize", finalizeNode)
    .addNode("sanitize", sanitizeNode)
    .addEdge(START, "guardrail")
    .addConditionalEdges("guardrail", routeAfterGuardrail, ["agent", "sanitize"])
    .addConditionalEdges("agent", routeAfterAgent, ["tools", "finalize", "sanitize"])
    .addEdge("tools", "agent")
    .addEdge("finalize", "sanitize")
    .addEdge("sanitize", END);

  return workflow.compile();
}

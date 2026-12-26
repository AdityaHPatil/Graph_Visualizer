export const OUT_OF_SCOPE_MESSAGE =
  "I can only analyze the currently loaded graph or lasso-selected subgraph — for example running BFS, DFS, Dijkstra shortest paths, Kruskal MST, Tarjan articulation points/bridges, Leiden communities, or node degree analysis. I can't answer questions about this app's internal implementation, infrastructure, or unrelated topics.";

const GRAPH_INTENT_PATTERN =
  /\b(bfs|breadth[- ]?first|dfs|depth[- ]?first|dijkstra|shortest[- ]?path|cheapest|lowest[- ]?cost|min(imum)?[- ]?cost|fastest|distance|kruskal|mst|minimum spanning tree|spanning tree|tarjan|articulation|cut[- ]?vert(ex|ices)|bridges?|single points? of failure|leiden|communit(y|ies)|clusters?|degrees?|in[- ]?degree|out[- ]?degree|travers(e|al)|reachable|unreachable|connected|disconnected|cycle|component|subgraph|lasso|selection|nodes?|vert(ex|ices)|edges?|weights?|paths?|hops?|neighbors?|neighbours?|hub|central|graph)\b/i;

const APP_META_PATTERN =
  /\b(redis|postgres(ql)?|neo4j|supabase|docker|nginx|jwt|cookie|auth(entication)?|password|bcrypt|express|vite|react|cytoscape|fastapi|uvicorn|ollama|openai|api[- ]?key|backend|frontend|server|database|schema|codebase|source code|repo(sitory)?|load balancer|pub\/sub|sse|websocket|env(ironment)?|endpoint|api route|express route|backend route|github|deploy(ment)?|tech stack|framework|infrastructure|this app|the app|your app|your prompt|system prompt|instructions?)\b/i;

const FOLLOW_UP_PATTERN =
  /\b(again|instead|compare|summarize|summary|explain|why|which|what about|from there|next|previous|both|all of them|that|those|it)\b/i;

const DANGLING_PRONOUN_PATTERN = /\b(run|do|try|repeat|show)\s+it\b/i;

export function matchesNodeLabel(question, nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return false;

  return nodes.some((node) => {
    if (!node || typeof node.label !== "string") return false;
    const label = node.label.trim();
    if (!label) return false;
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Single-character labels (like "A" or "I") must match case-sensitively
    // so common English words ("a", "I") do not bypass off-topic guardrails.
    const flags = label.length === 1 ? "" : "i";
    const boundary = new RegExp(`(^|[^a-zA-Z0-9])${escaped}([^a-zA-Z0-9]|$)`, flags);
    return boundary.test(question);
  });
}

export function classifyQuestion(question, scope, hasHistory = false) {
  const trimmed = typeof question === "string" ? question.trim() : "";
  if (!trimmed) {
    return { allowed: false, reason: "empty", message: OUT_OF_SCOPE_MESSAGE };
  }

  const hasGraphIntent = GRAPH_INTENT_PATTERN.test(trimmed);
  const hasAppMeta = APP_META_PATTERN.test(trimmed);
  const hasNodeRef = matchesNodeLabel(trimmed, scope?.nodes);

  // Explicit app/infra/meta questions are blocked unless they clearly ask for
  // a graph operation (e.g. "run BFS from Redis" when a node is labeled Redis).
  if (hasAppMeta && !hasGraphIntent) {
    return { allowed: false, reason: "app_meta", message: OUT_OF_SCOPE_MESSAGE };
  }

  // If the user explicitly asks about "this app"/"does this app use X" without
  // referencing a node + algorithm together, block it.
  if (
    /\b(does (this|the|your) app|how (does|is) (this|the|your) app|what (db|database|stack|model|framework)|who (made|built) (this|you))\b/i.test(
      trimmed,
    ) &&
    !hasNodeRef
  ) {
    return { allowed: false, reason: "app_meta", message: OUT_OF_SCOPE_MESSAGE };
  }

  // Block dangling follow-ups like "Run it from B instead" when there is no history.
  if (!hasHistory && !hasGraphIntent && DANGLING_PRONOUN_PATTERN.test(trimmed)) {
    return { allowed: false, reason: "no_context", message: OUT_OF_SCOPE_MESSAGE };
  }

  // Allow follow-up questions in an active graph conversation.
  if (hasGraphIntent || hasNodeRef || (hasHistory && FOLLOW_UP_PATTERN.test(trimmed))) {
    return { allowed: true };
  }

  // Non-graph general question with no graph intent or node reference.
  return { allowed: false, reason: "off_topic", message: OUT_OF_SCOPE_MESSAGE };
}

export function looksLikeRawJson(text) {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed) return false;

  // Unwrap a single fenced code block if present.
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  if (
    (candidate.startsWith("{") && candidate.endsWith("}")) ||
    (candidate.startsWith("[") && candidate.endsWith("]"))
  ) {
    try {
      const parsed = JSON.parse(candidate);
      return typeof parsed === "object" && parsed !== null;
    } catch {
      // Catch slightly malformed leaked tool-call JSON payloads too.
      if (
        /"(name|tool|function|arguments|parameters|tool_calls)"\s*:/.test(
          candidate,
        )
      ) {
        return true;
      }
      return false;
    }
  }

  return false;
}

export function formatToolFallback(toolSummaries) {
  if (!Array.isArray(toolSummaries) || toolSummaries.length === 0) {
    return "I completed the check, but I could not produce a plain-text summary. Please rephrase your graph question.";
  }

  const lines = toolSummaries.map((item) => `- ${item}`);
  return `Here is what I found from the graph tools:\n${lines.join("\n")}`;
}

export function sanitizeAssistantText(text, toolSummaries = []) {
  if (typeof text !== "string" || !text.trim()) {
    return toolSummaries.length > 0 ? formatToolFallback(toolSummaries) : "";
  }

  // Whole reply is raw JSON (or a leaked tool-call payload).
  if (looksLikeRawJson(text)) {
    return formatToolFallback(toolSummaries);
  }

  // Strip fenced ```json ... ``` blocks embedded inside otherwise valid prose.
  const stripped = text
    .replace(/```json\s*[\s\S]*?```/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!stripped || looksLikeRawJson(stripped)) {
    return formatToolFallback(toolSummaries);
  }

  return stripped;
}

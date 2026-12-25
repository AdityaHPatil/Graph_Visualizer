import { useEffect, useRef, useState } from "react";
import { API_URL } from "../constants/config";

function parseServerEvents(buffer, onEvent) {
  const events = buffer.split(/\r?\n\r?\n/);
  const remainder = events.pop() ?? "";

  for (const eventText of events) {
    let eventName = "message";
    const dataLines = [];

    for (const line of eventText.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length > 0) {
      onEvent(eventName, JSON.parse(dataLines.join("\n")));
    }
  }

  return remainder;
}

export default function AgentChat({
  graph,
  selection,
  onVisualization,
  visualization,
}) {
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const hasSelection = selection.nodes.length > 0;
  const activeScope = hasSelection ? selection : graph;
  const activeScopeSignature = JSON.stringify({
    nodes: activeScope.nodes,
    edges: activeScope.edges,
    directed: graph.directed,
  });
  const requestControllerRef = useRef(null);

  useEffect(() => {
    onVisualization(null);
    return () => requestControllerRef.current?.abort();
  }, [activeScopeSignature, onVisualization]);

  async function sendQuestion(event) {
    event.preventDefault();
    const prompt = question.trim();
    if (!prompt || loading) return;

    const scopeType = hasSelection ? "selection" : "graph";
    const assistantId = crypto.randomUUID();
    const requestController = new AbortController();
    requestControllerRef.current = requestController;
    const previousHistory = messages
      .filter((message) => message.content.trim())
      .map(({ role, content }) => ({ role, content }));

    setMessages((current) => [
      ...current,
      { id: crypto.randomUUID(), role: "user", content: prompt },
      { id: assistantId, role: "assistant", content: "", tools: [] },
    ]);
    setQuestion("");
    setLoading(true);
    setStatus("Connecting to the graph agent...");
    setError("");
    onVisualization(null);

    function updateAssistant(update) {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId ? update(message) : message,
        ),
      );
    }

    try {
      const response = await fetch(`${API_URL}/api/agent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal: requestController.signal,
        body: JSON.stringify({
          question: prompt,
          history: previousHistory,
          scopeType,
          scope: {
            nodes: activeScope.nodes,
            edges: activeScope.edges,
            directed: graph.directed,
          },
        }),
      });

      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.message || "Could not reach the graph agent");
      }
      if (!response.body) {
        throw new Error("The graph agent did not return a response stream");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      function handleEvent(eventName, data) {
        if (eventName === "status") {
          setStatus(data.message || "Analyzing graph...");
        } else if (eventName === "tool") {
          updateAssistant((message) => ({
            ...message,
            tools: [...message.tools, data],
          }));
        } else if (eventName === "visualization") {
          onVisualization(data);
        } else if (eventName === "token") {
          updateAssistant((message) => ({
            ...message,
            content: message.content + (data.text || ""),
          }));
        } else if (eventName === "error") {
          throw new Error(data.message || "The graph agent encountered an error");
        } else if (eventName === "done") {
          setStatus("");
        }
      }

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        buffer = parseServerEvents(buffer, handleEvent);
      }

      buffer += decoder.decode();
      parseServerEvents(`${buffer}\n\n`, handleEvent);
      setStatus("");
    } catch (requestError) {
      if (requestError instanceof Error && requestError.name === "AbortError") {
        updateAssistant((assistant) => ({
          ...assistant,
          content: "Request cancelled because the graph scope changed.",
        }));
        setStatus("");
        return;
      }

      const message =
        requestError instanceof Error
          ? requestError.message
          : "Could not complete the graph agent request";
      setError(message);
      updateAssistant((assistant) => ({
        ...assistant,
        content: assistant.content || message,
      }));
      setStatus("");
    } finally {
      if (requestControllerRef.current === requestController) {
        requestControllerRef.current = null;
      }
      setLoading(false);
    }
  }

  return (
    <section className="control-panel agent-panel" aria-labelledby="agent-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Ask your graph</p>
          <h2 id="agent-title">Graph agent</h2>
          <p className="panel-description">
            Ask about paths, connectivity, critical vertices, communities, or
            other graph properties. The agent runs graph algorithms and can
            highlight their results on the canvas.
          </p>
        </div>
        <span className="agent-scope-badge">
          {hasSelection ? "Lasso subgraph" : "Entire graph"} ·{" "}
          {activeScope.nodes.length} vertices
        </span>
      </div>

      <div className="agent-messages" aria-live="polite">
        {messages.length === 0 && (
          <p className="agent-empty">
            {hasSelection
              ? "Your questions will use the lasso-selected subgraph."
              : "Lasso-select vertices to ask about a subgraph, or ask about the entire graph."}
          </p>
        )}
        {messages.map((message) => (
          <article
            className={`agent-message agent-message-${message.role}`}
            key={message.id}
          >
            <strong>{message.role === "user" ? "You" : "Graph agent"}</strong>
            {message.content && <p>{message.content}</p>}
            {message.tools?.length > 0 && (
              <ul className="agent-tool-list">
                {message.tools.map((tool, index) => (
                  <li key={`${tool.name}-${index}`}>
                    <span>{tool.name.replaceAll("_", " ")}</span>
                    <span>{tool.summary}</span>
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
        {loading && (
          <p className="agent-status" role="status">
            {status || "Working..."}
          </p>
        )}
      </div>

      {error && (
        <p className="agent-error" role="alert">
          {error}
        </p>
      )}

      {visualization && (
        <p className="agent-visualization" role="status">
          <strong>Canvas highlight:</strong> {visualization.title}.{" "}
          {visualization.type === "bfs" ||
          visualization.type === "dfs" ||
          visualization.type === "dijkstra"
            ? "Green = visited/path nodes; amber = current or target node."
            : visualization.type === "mst"
              ? "Green edges = minimum spanning tree."
              : visualization.type === "tarjan"
                ? "Amber nodes = articulation points; green edges = bridges."
                : visualization.type === "communities"
                  ? "Distinct node colors = detected communities."
                  : "Largest green nodes = highest degree."}
        </p>
      )}

      <form className="agent-form" onSubmit={sendQuestion}>
        <label className="sr-only" htmlFor="agent-question">
          Ask a question about this graph
        </label>
        <textarea
          id="agent-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form.requestSubmit();
            }
          }}
          placeholder="e.g. Find the shortest path from A to C"
          maxLength={2000}
          rows={2}
          disabled={loading}
        />
        <button type="submit" disabled={loading || !question.trim()}>
          {loading ? "Analyzing..." : "Ask agent"}
        </button>
      </form>
      <p className="agent-hint">
        {hasSelection
          ? "Only selected vertices and their internal edges are included."
          : "No lasso selection is active; the full graph is in scope."}{" "}
        Press Enter to send, Shift+Enter for a new line.
      </p>
    </section>
  );
}

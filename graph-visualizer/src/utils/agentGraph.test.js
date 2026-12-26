import assert from "node:assert/strict";
import test from "node:test";
import { buildAgentGraph } from "./agentGraph.js";
import { OUT_OF_SCOPE_MESSAGE } from "./agentGuardrails.js";

const sampleScope = {
  directed: false,
  nodes: [
    { id: "n1", label: "A" },
    { id: "n2", label: "B" },
    { id: "n3", label: "C" },
  ],
  edges: [
    { id: "e1", source: "n1", target: "n2", weight: 1 },
    { id: "e2", source: "n2", target: "n3", weight: 1 },
  ],
};

function makeRecorder() {
  const events = [];
  const emit = (event, data) => events.push({ event, data });
  return { events, emit };
}

test("guardrail node blocks app/infra question without calling LLM", async () => {
  let llmCalls = 0;
  const mockClient = {
    chat: {
      completions: {
        create: async () => {
          llmCalls += 1;
          throw new Error("LLM should not be called");
        },
      },
    },
  };

  const { events, emit } = makeRecorder();
  const app = buildAgentGraph({
    client: mockClient,
    model: "test-model",
    emit,
    isAborted: () => false,
  });

  const finalState = await app.invoke({
    question: "Does this app use Redis?",
    graphScope: sampleScope,
    scopeType: "graph",
    hasHistory: false,
    messages: [{ role: "user", content: "Does this app use Redis?" }],
  });

  assert.equal(llmCalls, 0);
  assert.equal(finalState.guardrailBlocked, true);
  assert.deepEqual(
    events.map((e) => e.event),
    ["token", "done"],
  );
  assert.equal(events[0].data.text, OUT_OF_SCOPE_MESSAGE);
});

test("single tool call loops agent -> tools -> agent -> sanitize", async () => {
  let callIndex = 0;
  const mockClient = {
    chat: {
      completions: {
        create: async () => {
          callIndex += 1;
          if (callIndex === 1) {
            return {
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "tc_1",
                        type: "function",
                        function: {
                          name: "run_bfs",
                          arguments: JSON.stringify({ start: "A" }),
                        },
                      },
                    ],
                  },
                },
              ],
            };
          }
          return {
            choices: [
              {
                message: {
                  role: "assistant",
                  content: "BFS from A visited A, B, and C.",
                },
              },
            ],
          };
        },
      },
    },
  };

  const { events, emit } = makeRecorder();
  const app = buildAgentGraph({
    client: mockClient,
    model: "test-model",
    emit,
    isAborted: () => false,
  });

  const finalState = await app.invoke({
    question: "Run BFS from A",
    graphScope: sampleScope,
    scopeType: "graph",
    hasHistory: false,
    messages: [{ role: "user", content: "Run BFS from A" }],
  });

  assert.equal(callIndex, 2);
  assert.equal(finalState.guardrailBlocked, false);
  assert.equal(finalState.round, 2);
  assert.equal(events.some((e) => e.event === "tool" && e.data.name === "run_bfs"), true);
  assert.equal(events.some((e) => e.event === "visualization" && e.data.type === "bfs"), true);
  assert.equal(events.find((e) => e.event === "token")?.data.text, "BFS from A visited A, B, and C.");
  assert.equal(events[events.length - 1].event, "done");
});

test("sanitize node replaces raw JSON leak with plain-text tool summary", async () => {
  let callIndex = 0;
  const mockClient = {
    chat: {
      completions: {
        create: async () => {
          callIndex += 1;
          if (callIndex === 1) {
            return {
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "tc_1",
                        type: "function",
                        function: {
                          name: "run_bfs",
                          arguments: JSON.stringify({ start: "A" }),
                        },
                      },
                    ],
                  },
                },
              ],
            };
          }
          return {
            choices: [
              {
                message: {
                  role: "assistant",
                  content: '{"name":"run_bfs","parameters":{"start":"A"}}',
                },
              },
            ],
          };
        },
      },
    },
  };

  const { events, emit } = makeRecorder();
  const app = buildAgentGraph({
    client: mockClient,
    model: "test-model",
    emit,
    isAborted: () => false,
  });

  await app.invoke({
    question: "Run BFS from A",
    graphScope: sampleScope,
    scopeType: "graph",
    hasHistory: false,
    messages: [{ role: "user", content: "Run BFS from A" }],
  });

  const tokenText = events.find((e) => e.event === "token")?.data.text || "";
  assert.match(tokenText, /Here is what I found from the graph tools:/);
  assert.match(tokenText, /BFS from A/);
});

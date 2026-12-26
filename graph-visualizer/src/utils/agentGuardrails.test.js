import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyQuestion,
  formatToolFallback,
  looksLikeRawJson,
  OUT_OF_SCOPE_MESSAGE,
  sanitizeAssistantText,
} from "./agentGuardrails.js";

const sampleScope = {
  directed: true,
  nodes: [
    { id: "1", label: "A" },
    { id: "2", label: "B" },
    { id: "3", label: "Redis" },
  ],
  edges: [{ id: "e1", source: "1", target: "2", weight: 4 }],
};

test("blocks app/infrastructure questions without graph intent", () => {
  const cases = [
    "Does this app use Redis?",
    "What database do you use?",
    "How does authentication work with JWT cookies?",
    "Explain the docker-compose nginx setup",
    "What is the capital of France?",
  ];

  for (const question of cases) {
    const result = classifyQuestion(question, sampleScope);
    assert.equal(result.allowed, false, `Expected blocked: ${question}`);
    assert.equal(result.message, OUT_OF_SCOPE_MESSAGE);
  }
});

test("allows graph analysis questions including nodes named after tech terms", () => {
  const cases = [
    "Run BFS from A",
    "Find the shortest path from A to B",
    "Run BFS from Redis",
    "Show articulation points and bridges",
    "Detect communities using Leiden",
    "Which node has the highest degree?",
    "Compute MST for this graph",
    "What is reachable from A?",
  ];

  for (const question of cases) {
    const result = classifyQuestion(question, sampleScope);
    assert.equal(result.allowed, true, `Expected allowed: ${question}`);
  }
});

test("allows short follow-ups when conversation history exists", () => {
  assert.equal(
    classifyQuestion("Can you explain that?", sampleScope, true).allowed,
    true,
  );
  assert.equal(
    classifyQuestion("Can you explain that?", sampleScope, false).allowed,
    false,
  );
});

test("detects raw JSON and leaked tool-call payloads", () => {
  assert.equal(
    looksLikeRawJson('{"name":"run_bfs","parameters":{"start":"A"}}'),
    true,
  );
  assert.equal(
    looksLikeRawJson('```json\n{"order":["A","B"]}\n```'),
    true,
  );
  assert.equal(looksLikeRawJson("BFS from A visited A, then B."), false);
});

test("sanitizes raw JSON output into plain-text fallback", () => {
  const summaries = ["BFS from A (2/3 visited)"];
  assert.equal(
    sanitizeAssistantText('{"name":"run_bfs","arguments":{"start":"A"}}', summaries),
    formatToolFallback(summaries),
  );
  assert.equal(
    sanitizeAssistantText(
      'BFS visited A then B.\n\n```json\n{"order":["A","B"]}\n```',
      summaries,
    ),
    "BFS visited A then B.",
  );
});

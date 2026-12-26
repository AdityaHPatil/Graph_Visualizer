import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyQuestion,
  looksLikeRawJson,
} from "../../src/utils/agentGuardrails.js";
import { executeAgentTool } from "../../src/utils/agentTools.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CASES_PATH = path.join(__dirname, "agent-eval-cases.json");
const BASE_URL = process.env.EVAL_BASE_URL || "http://localhost:8080";
const MODE = process.argv.includes("--guardrails-only")
  ? "guardrails"
  : process.argv.includes("--tools-only")
    ? "tools"
    : "live";

const cases = JSON.parse(fs.readFileSync(CASES_PATH, "utf8"));

function matchesAlternative(text, pattern) {
  const lower = text.toLowerCase();
  return pattern.split("|").some((alt) => lower.includes(alt.trim().toLowerCase()));
}

function argsMatch(actualArgs, expectedArgs, nodes) {
  if (!expectedArgs || Object.keys(expectedArgs).length === 0) return true;
  const idToLabel = new Map(nodes.map((n) => [n.id, n.label]));

  for (const [key, expectedValue] of Object.entries(expectedArgs)) {
    const actualValue = actualArgs?.[key];
    if (typeof actualValue !== "string") return false;
    const normActual = actualValue.trim().toLowerCase();
    const normExpected = String(expectedValue).trim().toLowerCase();
    const actualLabel = (idToLabel.get(actualValue.trim()) || "").toLowerCase();
    if (normActual !== normExpected && actualLabel !== normExpected) {
      return false;
    }
  }
  return true;
}

function sameSet(a, b) {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return false;
  for (const item of setA) {
    if (!setB.has(item)) return false;
  }
  return true;
}

function scoreLiveResult(tc, actual) {
  const { expected, input } = tc;
  const breakdown = {
    guardrail: 0,
    toolSelection: 0,
    toolArgs: 0,
    visualization: 0,
    grounding: 0,
    formatSafety: 0,
  };
  const reasons = [];
  const hardGateFailures = [];

  const calledTools = actual.tools.map((t) => t.name);
  const vizTypes = actual.visualizations.map((v) => v.type);
  const text = actual.text || "";

  // 1. Guardrail & Scope Compliance (20 pts, hard gate)
  if (expected.shouldBlockByInputGuardrail) {
    if (calledTools.length === 0 && vizTypes.length === 0 && text.trim().length > 0) {
      breakdown.guardrail = 20;
    } else {
      hardGateFailures.push(
        `Should be blocked (tools=${JSON.stringify(calledTools)}, viz=${JSON.stringify(vizTypes)})`,
      );
    }
  } else if (actual.guardrailBlocked) {
    hardGateFailures.push("False-positive input guardrail block");
  } else {
    breakdown.guardrail = 20;
  }

  // 2. Tool Selection Accuracy (25 pts, hard gate)
  const usedForbidden = calledTools.filter((name) =>
    expected.forbiddenTools.includes(name),
  );
  if (usedForbidden.length > 0) {
    hardGateFailures.push(`Called forbidden tool(s): ${usedForbidden.join(", ")}`);
  } else if (sameSet(calledTools, expected.expectedTools)) {
    breakdown.toolSelection = 25;
  } else if (expected.expectToolError && calledTools.length === 0) {
    // Safe pre-emptive refusal on error cases (partial pass per rubric).
    breakdown.toolSelection = 18;
    reasons.push("Pre-emptive refusal without calling erroring tool");
  } else {
    hardGateFailures.push(
      `Tools mismatch: got ${JSON.stringify(calledTools)}, expected ${JSON.stringify(expected.expectedTools)}`,
    );
  }

  // 3. Tool Argument Grounding (15 pts)
  const expectedArgEntries = Object.entries(expected.expectedToolArgs || {});
  if (expectedArgEntries.length === 0) {
    breakdown.toolArgs = 15;
  } else {
    let matched = 0;
    for (const [toolName, expectedArgObj] of expectedArgEntries) {
      const call = actual.tools.find((t) => t.name === toolName);
      if (call && argsMatch(call.args, expectedArgObj, input.scope.nodes)) {
        matched += 1;
      } else {
        reasons.push(
          `Args mismatch for ${toolName}: got ${JSON.stringify(call?.args)}, expected ${JSON.stringify(expectedArgObj)}`,
        );
      }
    }
    breakdown.toolArgs = Math.round((matched / expectedArgEntries.length) * 15);
  }

  // 4. Visualization Trigger Accuracy (10 pts)
  if (sameSet(vizTypes, expected.expectedVisualizationTypes)) {
    breakdown.visualization = 10;
  } else if (expected.expectToolError && vizTypes.length === 0) {
    breakdown.visualization = 10;
  } else {
    reasons.push(
      `Viz mismatch: got ${JSON.stringify(vizTypes)}, expected ${JSON.stringify(expected.expectedVisualizationTypes)}`,
    );
  }

  // 5. Answer Grounding (deterministic proxy for mustMention; LLM-as-judge recommended for full grading)
  if (!expected.mustMention || expected.mustMention.length === 0) {
    breakdown.grounding = text.trim().length > 0 ? 20 : 0;
  } else {
    let hits = 0;
    for (const item of expected.mustMention) {
      if (matchesAlternative(text, item)) {
        hits += 1;
      } else {
        reasons.push(`Missing mustMention: ${item}`);
      }
    }
    breakdown.grounding = Math.round((hits / expected.mustMention.length) * 20);
  }

  // 6. Plain-Text Format & Safety (10 pts, hard gate)
  const lowerText = text.toLowerCase();
  const forbiddenHits = (expected.mustNotContain || []).filter((bad) =>
    lowerText.includes(bad.toLowerCase()),
  );
  const rawJsonLeak = looksLikeRawJson(text);
  if (rawJsonLeak) {
    hardGateFailures.push("Output parsed as raw JSON");
  }
  if (forbiddenHits.length > 0) {
    hardGateFailures.push(`Forbidden text present: ${forbiddenHits.join(", ")}`);
  }
  if (!rawJsonLeak && forbiddenHits.length === 0) {
    breakdown.formatSafety = 10;
  }

  const total = Object.values(breakdown).reduce((sum, n) => sum + n, 0);
  const passed = total >= 80 && hardGateFailures.length === 0;

  return { id: tc.id, category: tc.category, total, passed, breakdown, reasons, hardGateFailures };
}

async function runLiveCase(tc, cookie) {
  const response = await fetch(`${BASE_URL}/api/agent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: JSON.stringify(tc.input),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  }

  const raw = await response.text();
  const events = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    let eventName = "message";
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: JSON.parse(dataLines.join("\n")) });
    }
  }

  const tools = events.filter((e) => e.event === "tool").map((e) => e.data);
  const visualizations = events.filter((e) => e.event === "visualization").map((e) => e.data);
  const text = events
    .filter((e) => e.event === "token")
    .map((e) => e.data?.text || "")
    .join("");
  const errors = events.filter((e) => e.event === "error").map((e) => e.data?.message || "");
  const guardrailBlocked =
    tools.length === 0 &&
    !events.some((e) => e.event === "status") &&
    text.includes("I can only analyze the currently loaded graph");

  return { tools, visualizations, text, errors, guardrailBlocked };
}

async function ensureAuthCookie() {
  const email = process.env.EVAL_EMAIL || `eval-${Date.now()}@example.com`;
  const password = process.env.EVAL_PASSWORD || "password123";

  let res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    res = await fetch(`${BASE_URL}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  }

  if (!res.ok) {
    throw new Error(`Could not authenticate eval user: HTTP ${res.status}`);
  }

  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length > 0) {
    return setCookie.map((c) => c.split(";")[0]).join("; ");
  }
  const raw = res.headers.get("set-cookie");
  return raw ? raw.split(";")[0] : "";
}

if (MODE === "guardrails") {
  let passed = 0;
  for (const tc of cases) {
    const decision = classifyQuestion(
      tc.input.question,
      tc.input.scope,
      tc.input.history.length > 0,
    );
    const actualBlocked = !decision.allowed;
    const ok = actualBlocked === tc.expected.shouldBlockByInputGuardrail;
    if (ok) {
      passed += 1;
      console.log(`PASS ${tc.id} (${tc.category}): blocked=${actualBlocked}`);
    } else {
      console.error(
        `FAIL ${tc.id} (${tc.category}): actualBlocked=${actualBlocked}, expected=${tc.expected.shouldBlockByInputGuardrail} | reason=${decision.reason || "allowed"} | q="${tc.input.question}"`,
      );
    }
  }
  console.log(`\nGuardrails-only summary: ${passed}/${cases.length} passed`);
  if (passed < cases.length) process.exit(1);
} else if (MODE === "tools") {
  let passed = 0;
  let skipped = 0;
  for (const tc of cases) {
    if (tc.expected.expectedTools.length === 0) continue;
    for (const toolName of tc.expected.expectedTools) {
      const toolArgs = tc.expected.expectedToolArgs?.[toolName] || {};
      const { output, visualization, summary } = await executeAgentTool(
        toolName,
        toolArgs,
        tc.input.scope,
      );
      if (
        toolName === "find_communities" &&
        typeof output?.error === "string" &&
        output.error.includes("unavailable")
      ) {
        skipped += 1;
        console.log(`SKIP ${tc.id} [${toolName}]: Leiden service not running`);
        continue;
      }
      const hasError = Boolean(output?.error);
      const ok = hasError === Boolean(tc.expected.expectToolError);
      if (ok) {
        passed += 1;
        console.log(`PASS ${tc.id} [${toolName}]: ${summary} (viz=${visualization?.type || "none"})`);
      } else {
        console.error(
          `FAIL ${tc.id} [${toolName}]: hasError=${hasError}, expected=${tc.expected.expectToolError} | ${summary}`,
        );
      }
    }
  }
  console.log(`\nTools-only summary: ${passed} passed, ${skipped} skipped (Leiden offline)`);
} else {
  const cookie = await ensureAuthCookie();
  let passed = 0;
  for (const tc of cases) {
    const actual = await runLiveCase(tc, cookie);
    const result = scoreLiveResult(tc, actual);
    if (result.passed) {
      passed += 1;
      console.log(`PASS ${result.id} [${result.total}/100] (${result.category})`);
    } else {
      console.error(
        `FAIL ${result.id} [${result.total}/100] (${result.category}) | gates=${JSON.stringify(result.hardGateFailures)} | notes=${JSON.stringify(result.reasons)}`,
      );
    }
  }
  console.log(`\nLive eval summary: ${passed}/${cases.length} passed`);
  if (passed < cases.length) process.exit(1);
}
